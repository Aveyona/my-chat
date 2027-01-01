/*
 * My Chat: bublina a panel chatu na webe (bez knižníc).
 * Zoznam miestností (Všeobecné, Snooker) s neprečítanými, otvorená miestnosť so správami a písaním.
 * Synchronizácia cez malý statický súbor live.json („zvonček“, pozri schedule a tick), celý dopyt len pri zmene.
 * Hostia čítajú, písať môžu prihlásení.
 */
(function () {
	'use strict';
	// Ikony hovoru (SVG, nie emoji): mikrofón a reproduktor; „vypnuté“ = tá istá ikona + červená šikmá čiara navrch.
	var IC_COPY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>';
	var IC_OK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
	var IC_MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7"/></svg>';
	var IC_SPK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z" fill="currentColor" fill-opacity=".25"/><path class="w" d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>';
	var IC_SLASH = '<svg class="x" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16" stroke="#0008" stroke-width="5" stroke-linecap="round"/><path d="M4 4l16 16" stroke="#ff3b4a" stroke-width="2.6" stroke-linecap="round"/></svg>';
	function callIco(kind, off) {
		return '<span class="myc-ico myc-ico-' + kind + (off ? ' off' : '') + '">' + (kind === 'mic' ? IC_MIC : IC_SPK) + IC_SLASH + '</span>';
	}

	var C = window.MYC_CONFIG;
	if (!C || document.getElementById('myc-root')) {
		return;
	}
	var store = {
		get: function (k) {
			try {
				return window.localStorage.getItem('myc_' + k);
			} catch (e) {
				return null;
			}
		},
		set: function (k, v) {
			try {
				window.localStorage.setItem('myc_' + k, v);
			} catch (e) {}
		},
	};
	// rozpísané správy (0.74.0): text v poli sa pamätá pre každú miestnosť v tomto prehliadači (nie v šifrovaných),
	// najviac 60 miestností, po 14 dňoch sa zabudne
	var Draft = {
		all: function () {
			try {
				var o = JSON.parse(store.get('drafts') || '{}');
				return o && typeof o === 'object' ? o : {};
			} catch (e) {
				return {};
			}
		},
		key: function (rid) {
			return ((S.me && S.me.id) || 'g') + ':' + rid;
		},
		get: function (rid) {
			var d = Draft.all()[Draft.key(rid)];
			return d && Date.now() - d.at < 14 * 864e5 ? d.t : '';
		},
		set: function (rid, t) {
			if (!rid) {
				return;
			}
			var o = Draft.all(), k = Draft.key(rid);
			var had = !!o[k];
			t = String(t || '');
			if (t.trim()) {
				o[k] = { t: t.slice(0, 8000), at: Date.now() };
			} else {
				delete o[k];
			}
			var ks = Object.keys(o);
			if (ks.length > 60) {
				ks.sort(function (a, b) {
					return o[a].at - o[b].at;
				}).slice(0, ks.length - 60).forEach(function (x) {
					delete o[x];
				});
			}
			store.set('drafts', JSON.stringify(o));
			return had !== !!o[k];
		},
	};
	var S = { ttls: { 300: '5 minút', 3600: '1 hodina', 86400: '24 hodín', 604800: '7 dní', 2592000: '30 dní' }, open: false, room: 0, last: 0, rooms: [], online: [], me: C.user, msgs: [], timer: 0, busy: false, lastPrev: null, v: null, lastFull: 0, idle: 0, guestTok: C.user ? '' : store.get('guest') || '', ws: null, wsOk: false, wsAuth: false, wsAnon: false, wst: '', pres: null, onlineWeb: [], typing: {}, typingT: 0, ttlRoom: {} };
	// časovač mazania správ
	var ttlShort = function (sec) {
		sec = +sec;
		return sec >= 86400 ? Math.round(sec / 86400) + ' d' : sec >= 3600 ? Math.round(sec / 3600) + ' h' : Math.round(sec / 60) + ' min';
	};
	var leftText = function (exp) {
		var l = exp - Math.floor(Date.now() / 1000);
		if (l <= 60) {
			return 'o chvíľu';
		}
		return l >= 172800 ? 'o ' + Math.round(l / 86400) + ' dní' : l >= 3600 ? 'o ' + Math.round(l / 3600) + ' h' : 'o ' + Math.round(l / 60) + ' min';
	};
	var setExp = function (row, exp, lock) {
		exp = +exp || 0;
		row.dataset.exp = exp ? String(exp) : '';
		if (lock !== undefined) {
			row.dataset.lock = lock ? '1' : '';
			if (lock && !(S.me && S.me.admin)) {
				var tbx = row.querySelector('.act .myc-tb');
				if (tbx) {
					tbx.remove(); // autor už časovač meniť nemôže
				}
			}
		}
		var x = row.querySelector('.x');
		var lab = row.querySelector('.myc-exp');
		if (!exp) {
			if (lab) {
				lab.remove();
			}
			return;
		}
		if (!lab && x) {
			lab = el('span', 'myc-exp');
			var t0 = x.querySelector('.t');
			x.insertBefore(lab, t0);
		}
		if (lab) {
			lab.textContent = '⏳' + (row.dataset.lock ? '🔒' : '') + ' ' + leftText(exp);
			lab.title = 'Správa sa zmaže ' + new Date(exp * 1000).toLocaleString('sk-SK') + (row.dataset.lock ? ' (nastavil správca, autor to nemôže zmeniť)' : '');
		}
	};
	// každých 20 s: odpočet a odstránenie zmazaných
	setInterval(function () {
		var now = Math.floor(Date.now() / 1000);
		document.querySelectorAll('#myc-root .myc-m[data-exp]').forEach(function (r) {
			var e = +r.dataset.exp;
			if (!e) {
				return;
			}
			if (e <= now) {
				// vypršala: namiesto obsahu „Správa sa vymazala po čase“
				r.dataset.exp = '';
				r.classList.add('del');
				r.querySelectorAll('.act, .myc-exp, .myc-pvs, .myc-thb, .myc-rx, .myc-rxb, .myc-poll, .myc-ev').forEach(function (n) {
					n.remove();
				});
				var xx = r.querySelector('.x');
				if (xx) {
					var tt = xx.querySelector('.t');
					Array.prototype.slice.call(xx.childNodes).forEach(function (n) {
						if (n !== tt) {
							n.remove();
						}
					});
					xx.insertBefore(el('span', 'myc-deleted', '⏳ Správa sa vymazala po čase'), tt);
				}
			} else {
				setExp(r, e);
			}
		});
	}, 20000);
	// odpoveď v šifrovanej správe: citát ide spolu s textom v šifre (server ho nevidí)
	var RQ = '\u2063R';
	var wrapReply = function (text, q) {
		return q === null || q === undefined ? text : RQ + JSON.stringify({ q: q, t: text });
	};
	// preposlaná správa: prvý riadok [[fwd:Meno|Miestnosť]] = hlavička „Preposlané od“
	var splitFwd = function (text) {
		var mm = /^\[\[fwd:([^|\]]*)\|([^\]]*)\]\]\n?/.exec(text || '');
		return mm ? { f: [mm[1], mm[2]], t: text.slice(mm[0].length) } : { f: null, t: text };
	};
	var fwdHead = function (f) {
		return el('div', 'myc-fwd', '↪ Preposlané od ' + f[0] + (f[1] ? ' · ' + f[1] : ''));
	};
	var unwrapReply = function (plain) {
		if (typeof plain === 'string' && plain.indexOf(RQ) === 0) {
			try {
				var o = JSON.parse(plain.slice(RQ.length));
				return { q: String(o.q || ''), t: String(o.t || '') };
			} catch (e) {
				/* poškodené, ukáže sa ako text */
			}
		}
		return { q: null, t: plain };
	};
	var snip = function (t) {
		t = String(t || '').replace(/^\[\[fwd:[^\]]*\]\]\n?/, '↪ ').replace(/\s+/g, ' ').trim();
		return t.length > 160 ? t.slice(0, 157) + '…' : t;
	};
	// časovač mazania pri písaní: predvolene vypnutý, zvlášť pre každú miestnosť, nepamätá sa po obnovení stránky
	// časovač v miestnosti: ručne zvolený, inak predvolený z nastavení (Správy a písanie)
	// :) a podobné na smajlíky (len samostatne stojace, nie v odkazoch); vypína sa v nastaveniach Smajlíky
	var SMILE = [[':-)', '🙂'], [':)', '🙂'], [':-D', '😃'], [':D', '😃'], [';-)', '😉'], [';)', '😉'], [':-(', '🙁'], [':(', '🙁'], [':-P', '😛'], [':P', '😛'], [':p', '😛'], [':-O', '😮'], [':O', '😮'], [':o', '😮'], [":'(", '😢'], ['<3', '❤️'], ['xD', '😆'], ['XD', '😆'], [':*', '😘'], ['8-)', '😎'], [':/', '😕']];
	var smileys = function (t) {
		var p = myPrefs();
		if (!t || (p.smile_conv !== undefined && !+p.smile_conv) || /^```/.test(t)) {
			return t;
		}
		return t.split(/(\s+)/).map(function (w) {
			for (var i = 0; i < SMILE.length; i++) {
				if (w === SMILE[i][0]) {
					return SMILE[i][1];
				}
			}
			return w;
		}).join('');
	};
	var QRX_DEF = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '👏'];
	var quickRx = function () {
		var q = myPrefs().quick_rx;
		return q && q.length ? q.slice(0, 8) : QRX_DEF;
	};
	var ttlOf = function (rid) {
		if (!S.me || S.me.guest) {
			return 0;
		}
		return S.ttlRoom[rid] !== undefined ? +S.ttlRoom[rid] : +(myPrefs().ttl_def || 0);
	};
	var ttlNow = function () {
		return ttlOf(S.room);
	};
	try {
		localStorage.removeItem('myc_ttl'); // staršia verzia si časovač pamätala natrvalo
	} catch (e) {
		/* nič */
	}
	var ttlMenu = function (m, bub, row) {
		var old = bub.querySelector('.myc-ttlmenu');
		if (old) {
			old.remove();
			return;
		}
		var menu = el('div', 'myc-ttlmenu');
		menu.appendChild(el('span', '', 'Zmazať po:'));
		Object.keys(S.ttls).map(Number).concat([0]).forEach(function (sec) {
			var b = el('button', 'myc-mini', sec ? S.ttls[sec] : 'nemazať');
			b.type = 'button';
			b.addEventListener('click', function () {
				api('messages/' + m.id + '/expire', { method: 'POST', body: { sec: sec } }).then(function (r) {
					m.exp = r.exp;
					setExp(row, r.exp, r.lock);
					menu.remove();
					toast(r.exp ? 'Správa sa zmaže ' + leftText(r.exp) + '.' : 'Správa sa nebude mazať.');
				}, function (e) {
					toast(e.message);
				});
			});
			menu.appendChild(b);
		});
		bub.appendChild(menu);
	};
	// moderný popup nad prvkom s celým textom (popis skupiny, miestnosti); na dotyk ťuknutím na upozornenie
	var tipEl = null;
	var tipAnchor = null;
	var tipHide = function () {
		if (tipEl) {
			tipEl.classList.remove('on');
		}
	};
	var tipShow = function (anchor, text, force) {
		var sm = anchor.querySelector('small');
		if (!text || (!force && sm && sm.scrollWidth <= sm.clientWidth)) {
			return;
		}
		if (!tipEl) {
			tipEl = el('div', 'myc-tip');
			tipEl.setAttribute('role', 'tooltip');
			document.body.appendChild(tipEl);
			window.addEventListener('scroll', tipHide, true);
			document.addEventListener('pointerdown', function (e) {
				if (tipAnchor && !tipAnchor.contains(e.target)) {
					tipHide();
				}
			}, true);
		}
		tipAnchor = anchor;
		tipEl.textContent = text;
		tipEl.classList.add('on');
		var a = anchor.getBoundingClientRect();
		var w = Math.min(300, window.innerWidth - 16);
		tipEl.style.maxWidth = w + 'px';
		var t = tipEl.getBoundingClientRect();
		var x = Math.max(8, Math.min(a.left + 14, window.innerWidth - t.width - 8));
		var y = a.top - t.height - 8;
		tipEl.classList.toggle('below', y < 8);
		tipEl.style.left = x + 'px';
		tipEl.style.top = (y < 8 ? a.bottom + 8 : y) + 'px';
		tipEl.style.setProperty('--ax', Math.max(12, Math.min(t.width - 12, a.left + Math.min(30, a.width / 2) - x)) + 'px');
	};
	var tip = function (anchor, text, force) {
		anchor.addEventListener('mouseenter', function () {
			tipShow(anchor, text, force);
		});
		anchor.addEventListener('mouseleave', tipHide);
		anchor.addEventListener('blur', tipHide);
		if (force) {
			anchor.addEventListener('click', function () {
				tipShow(anchor, text, true);
			});
		}
	};
	var GRP = { fav: '⭐ Moje miestnosti', alerts: 'Upozornenia', general: 'Všeobecné', news: 'Správy', club: 'Hedlajner klub', society: 'Spoločnosť', snooker: 'Snooker', trains: 'Vlaky', planes: 'Lietadlá', secure: 'Tajný kanál', channel: 'Kanály', req: 'Žiadosti o správu', dm: 'Súkromné', spam: 'Spam' };
	var GORDER = ['fav', 'channel', 'req', 'dm', 'alerts', 'general', 'club', 'society', 'news', 'snooker', 'trains', 'planes', 'secure', 'spam']; // 0.71.1: Spoločnosť nad Správami
	var ICON = { klubovna: '🛋️', 'nasa-hlavna': '🚒', kaviaren: '☕', klub: '💬', live: '🔴', 'vtip-dna': '😂', 'tema-dna': '🗞️', bazar: '🛒', drive: '🚗', haluze: '🤪', domace: '🇸🇰', svet: '🌍', vojna: '⚔️', ekonomika: '💶', sport: '⚽', tech: '💻', hlavna: '💬', hedlajner: '📰', oddych: '🎵', pomoc: '💡', snooker: '🎱', vlaky: '🚂', 'vlaky-porucha': '🛠️', super: '🤝', liga: '🏆', trening: '🎯', divaci: '👀', profi: '⭐', upozornenia: '⚠️', politika: '🏛️', drahota: '🧾', konspiracie: '👁️', hoaxy: '🔎', podvody: '🚨', zahady: '🛸', spiritualita: '🔮', ai: '🤖', skolstvo: '🎓', investovanie: '📈', zdravotnictvo: '🏥', byvanie: '🏠', hudba: '🎸', doprava: '🚆', priroda: '🌱', kultura: '🎭', region: '📍', tajna: '🔐', pocul: '👂', spoved: '🕯️', praca: '💼', oznam: '📣', zdravie: '🩺', vztahy: '💔', peniaze: '💸', sukromie: '🛡️' };

	// 0.88.1 (bezpečnosť): tretí parameter je vždy TEXT (textContent) – mená, názvy a texty správ sa nikdy nevložia ako HTML.
	// Vlastné značky (ikony SVG) len cez elH.
	var el = function (tag, cls, text) {
		var e = document.createElement(tag);
		if (cls) {
			e.className = cls;
		}
		if (text != null && text !== '') {
			e.textContent = String(text);
		}
		return e;
	};
	var elH = function (tag, cls, html) {
		var e = el(tag, cls);
		if (html) {
			e.innerHTML = html;
		}
		return e;
	};
	// APP: celá stránka (hedlajner.sk/my-chat, neskôr chat.hedlajner.sk): obrázok dňa, vľavo moje chaty, vpravo otvorený chat
	var APP = !!C.app;
	var root = el('div', 'myc-root' + (APP ? ' myc-app' : ''));
	root.id = 'myc-root';
	var panel = el('div', 'myc-panel');
	panel.setAttribute('role', APP ? 'main' : 'dialog');
	panel.setAttribute('aria-label', 'Chat');
	var fab = elH('button', 'myc-fab', '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm3 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/></svg><span class="myc-badge"></span>');
	fab.type = 'button';
	fab.title = 'Chat';
	fab.setAttribute('aria-label', 'Otvoriť chat');
	var badge = fab.querySelector('.myc-badge');
	panel.innerHTML =
		'<div class="myc-head"><button type="button" data-a="back" title="Miestnosti" aria-label="Späť na miestnosti">‹</button>' + (!C.app && C.appUrl ? '<a class="myc-home" href="' + C.appUrl + '" title="Otvoriť Hedlajner Chat (chat.hedlajner.sk)" aria-label="Otvoriť Hedlajner Chat">' + (C.mark ? '<img src="' + C.mark + '" alt="" width="22" height="22">' : '') + '</a>' : '') + '<b>Chat</b>' + (C.app ? '<span class="myc-blurk" role="slider" tabindex="0" aria-label="Rozmazanie pozadia chatu" aria-valuemin="0" aria-valuemax="40" title="Rozmazanie pozadia – otáčaj ťahaním myšou hore/dole alebo kolieskom, dvojklik = predvolené"><i></i></span>' : '') + '<span class="myc-online" data-a="who" title="Kto je online"></span>' + (!C.app && C.appUrl ? '<a class="myc-full" href="' + C.appUrl + '" title="Chat na celú obrazovku" aria-label="Chat na celú obrazovku">⤢</a>' : '') + (C.user && C.lkJs ? '<button type="button" data-a="call" class="myc-callb" title="Pripojiť sa do hovoru" style="display:none">🎙 Pripojiť sa</button>' : '') + (C.user ? '<button type="button" data-a="bell" class="myc-bell" title="Upozornenia z tejto miestnosti" aria-label="Upozornenia z tejto miestnosti" style="display:none">🔕</button>' : '') + (C.app ? '<button type="button" data-a="pane" class="myc-paneb" title="Odložiť túto miestnosť do stĺpca vedľa (aj Ctrl+klik alebo stredné tlačidlo na miestnosť v zozname)" aria-label="Odložiť do stĺpca vedľa">⊞</button>' : '') + '<button type="button" data-a="find" title="Hľadať v správach (Ctrl+F)" aria-label="Hľadať v správach" style="display:none">🔍</button><button type="button" data-a="info" title="Info o kanáli" aria-label="Info o kanáli" style="display:none">ⓘ</button>' + (C.user ? '<button type="button" data-a="set" title="Nastavenia a môj účet" aria-label="Nastavenia a môj účet">⚙</button>' : '') + '<button type="button" data-a="close" title="Zavrieť" aria-label="Zavrieť chat">✕</button></div>' +
		'<div class="myc-who"></div><div class="myc-body"></div><div class="myc-foot"></div><div class="myc-toast"></div>';
	var side = null;
	var listBox = null;
	var setMode = null; // zobrazenie Telefón alebo Desktop (len aplikácia na celú stránku)
	if (APP) {
		var bg = C.bg || {};
		root.innerHTML =
			'<div class="myc-bg"></div><div class="myc-top"><a class="myc-brand" href="' + (C.home || '/') + '">' + (C.logo ? '<img class="myc-logo" src="' + C.logo + '" alt="Hedlajner" width="150" height="30">' : '') + '<span><span class="myc-btxt">Hedlajner </span><b>Chat</b></span></a><button type="button" class="myc-sideshow" title="Ukázať miestnosti (Ctrl+B)" aria-label="Ukázať zoznam miestností">☰ Miestnosti<i class="myc-ssb"></i></button><button type="button" class="myc-inst" title="Nainštalovať Hedlajner Chat ako aplikáciu (Android, Windows, iPhone)" style="display:none">📲 <span>Stiahnuť aplikáciu</span></button><span class="myc-sp"></span>' +
			'<span class="myc-modes" role="group" aria-label="Zobrazenie"><button type="button" data-mode="phone" title="Zobrazenie ako telefón">📱 Telefón</button><button type="button" data-mode="desktop" title="Zobrazenie na celú plochu">🖥 Desktop</button></span>' +
			'<span class="myc-me"></span></div><div class="myc-shell"><aside class="myc-side"><div class="myc-head"><span class="myc-tabs" role="tablist"><button type="button" data-tab="channels" role="tab">Miestnosti</button><button type="button" data-tab="contacts" role="tab">Kontakty</button></span><span class="myc-online2"></span><button type="button" class="myc-sidehide" title="Schovať panel (Ctrl+B)" aria-label="Schovať zoznam miestností">«</button><button type="button" class="myc-setback" title="Zavrieť nastavenia (Esc)">‹ Späť do chatu</button>' + '</div><div class="myc-list"></div><div class="myc-setnav"></div></aside></div><div class="myc-credit"></div>';
		if (bg.img) {
			var u = 'url("' + String(bg.img).replace(/"/g, '%22') + '")';
			root.querySelector('.myc-bg').style.backgroundImage = u;
			root.style.setProperty('--myc-day', u);
			S.dayBg = u;
		}
		var cr = root.querySelector('.myc-credit');
		if (bg.img) {
			var ctext = 'Obrázok dňa' + (bg.source ? ' z ' + bg.source : '') + (bg.title ? ': ' + bg.title : '') + (bg.author ? ' · ' + bg.author : '') + (bg.license ? ' · ' + bg.license : '');
			if (bg.page) {
				var ca = document.createElement('a');
				ca.href = bg.page;
				ca.target = '_blank';
				ca.rel = 'noopener';
				ca.textContent = ctext;
				cr.appendChild(ca);
			} else {
				var cs0 = document.createElement('span');
				cs0.textContent = ctext;
				cr.appendChild(cs0);
			}
			// 👁 podržať = chat skoro priehľadný, vidno obrázok dňa
			var eye = el('button', 'myc-peekb');
			eye.type = 'button';
			eye.title = 'Podrž a uvidíš celý obrázok dňa';
			eye.setAttribute('aria-label', 'Podrž a uvidíš celý obrázok dňa');
			eye.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
			var peek = function (on) {
				root.classList.toggle('myc-peek', on);
			};
			eye.addEventListener('pointerdown', function (e) {
				e.preventDefault();
				try {
					eye.setPointerCapture(e.pointerId);
				} catch (er) {}
				peek(true);
			});
			['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach(function (ev) {
				eye.addEventListener(ev, function () {
					peek(false);
				});
			});
			eye.addEventListener('keydown', function (e) {
				if (e.key === ' ' || e.key === 'Enter') {
					e.preventDefault();
					peek(true);
				}
			});
			eye.addEventListener('keyup', function () {
				peek(false);
			});
			eye.addEventListener('contextmenu', function (e) {
				e.preventDefault();
			});
			cr.appendChild(eye);
		}
		var meEl = root.querySelector('.myc-me');
		// zapnutá vysielačka: malá žltá vysielačka v hornej lište, klik otvorí vysielačku
		var wtInd = el('button', 'myc-wtind');
		wtInd.type = 'button';
		wtInd.style.display = 'none';
		wtInd.addEventListener('click', function () {
			WT.open();
		});
		meEl.parentNode.insertBefore(wtInd, meEl);
		if (C.user) {
			root.classList.add('myc-logged'); // prihlásený na mobile: prepínač je v Nastaveniach, Aplikácia; na počítači ostáva hore
			meEl.textContent = C.user.name;
			meEl.title = 'Nastavenia a môj účet';
			meEl.style.cursor = 'pointer';
		} else {
			meEl.innerHTML = '<a class="myc-btn" href="' + C.login + '">Prihlásiť sa</a>';
		}
		// 0.96.0/0.96.1: otočný gombík v hlavičke miestnosti – rozmazanie pozadia chatu (Desktop), pamätá sa v prehliadači.
		// Hlavička miestnosti vzniká až neskôr, preto udalosti cez root (delegovanie).
		(function () {
			var MAX = 40, DEF = 16;
			var v = parseInt(store.get('pblur'), 10);
			v = isNaN(v) ? DEF : Math.max(0, Math.min(MAX, v));
			var show = function (save) {
				root.style.setProperty('--myc-pblur', v + 'px');
				root.querySelectorAll('.myc-blurk').forEach(function (k) {
					k.style.setProperty('--k', String(v / MAX));
					k.setAttribute('aria-valuenow', String(v));
					k.dataset.v = v;
				});
				if (save) {
					store.set('pblur', String(v));
				}
			};
			var set = function (n) {
				n = Math.max(0, Math.min(MAX, Math.round(n)));
				if (n !== v) {
					v = n;
					show(true);
				}
			};
			show(false);
			setTimeout(function () {
				show(false); // gombík už existuje
			}, 0);
			var kOf = function (e) {
				return e.target && e.target.closest ? e.target.closest('.myc-blurk') : null;
			};
			var y0 = 0, v0 = 0, dk = null;
			root.addEventListener('pointerdown', function (e) {
				var k = kOf(e);
				if (!k) {
					return;
				}
				dk = k;
				y0 = e.clientY;
				v0 = v;
				k.classList.add('on');
				try {
					k.setPointerCapture(e.pointerId);
				} catch (x) {}
				e.preventDefault();
				e.stopPropagation();
			});
			root.addEventListener('pointermove', function (e) {
				if (dk) {
					set(v0 + (y0 - e.clientY) / 3); // 3 px pohybu = 1 stupeň
				}
			});
			var end = function () {
				if (dk) {
					dk.classList.remove('on');
					dk = null;
				}
			};
			root.addEventListener('pointerup', end);
			root.addEventListener('pointercancel', end);
			root.addEventListener('wheel', function (e) {
				if (!kOf(e)) {
					return;
				}
				e.preventDefault();
				set(v + (e.deltaY < 0 ? 2 : -2));
			}, { passive: false });
			root.addEventListener('dblclick', function (e) {
				if (kOf(e)) {
					set(DEF);
				}
			});
			root.addEventListener('click', function (e) {
				if (kOf(e)) {
					e.stopPropagation(); // klik na gombík nič iné nespúšťa
				}
			}, true);
			root.addEventListener('keydown', function (e) {
				if (!kOf(e)) {
					return;
				}
				if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
					e.preventDefault();
					set(v + 2);
				} else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
					e.preventDefault();
					set(v - 2);
				} else if (e.key === 'Home') {
					set(0);
				} else if (e.key === 'End') {
					set(MAX);
				}
			});
		})();
		// 0.91.0: ľavý panel sa dá schovať (Desktop) – « v hlavičke panela, ☰ Miestnosti pri logu, Ctrl+B; pamätá sa v prehliadači
		var sideHide = function (on) {
			root.classList.toggle('side-hidden', on);
			store.set('sidehide', on ? '1' : '0');
		};
		if (store.get('sidehide') === '1') {
			root.classList.add('side-hidden');
		}
		root.querySelector('.myc-sidehide').addEventListener('click', function () {
			sideHide(true);
		});
		root.querySelector('.myc-sideshow').addEventListener('click', function () {
			sideHide(false);
		});
		document.addEventListener('keydown', function (e) {
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'b' || e.key === 'B') && !root.classList.contains('mode-phone')) {
				var t = e.target;
				if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) {
					return; // v poli na písanie je Ctrl+B tučné písmo
				}
				e.preventDefault();
				sideHide(!root.classList.contains('side-hidden'));
			}
		});
		// červené tlačidlo Stiahnuť aplikáciu v strede hornej lišty (aj pre hostí), v nainštalovanej aplikácii sa skryje
		var instBtn = root.querySelector('.myc-inst');
		var isStandalone = function () {
			return !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || navigator.standalone);
		};
		if (!isStandalone() && 'serviceWorker' in navigator && /^chat\./.test(location.hostname)) {
			instBtn.style.display = '';
		}
		instBtn.addEventListener('click', function () {
			PWA.install();
		});
		window.addEventListener('appinstalled', function () {
			instBtn.style.display = 'none';
		});
		// host v nainštalovanej aplikácii: privítanie s ponukou prihlásenia alebo registrácie (raz za spustenie)
		if (!C.user && isStandalone()) {
			try {
				if (!sessionStorage.getItem('myc_gwel')) {
					sessionStorage.setItem('myc_gwel', '1');
					setTimeout(function () {
						guestWelcome();
					}, 600);
				}
			} catch (x) {}
		}
		side = root.querySelector('.myc-side');
		listBox = root.querySelector('.myc-list');
		setNav = root.querySelector('.myc-setnav');
		root.querySelector('.myc-setback').addEventListener('click', function () {
			closeSettings();
		});
		root.querySelector('.myc-shell').appendChild(panel);
		document.body.appendChild(root);
		panel.querySelector('[data-a="close"]').remove();
		panel.querySelector('[data-a="back"]').textContent = '☰';
		panel.querySelector('[data-a="back"]').title = 'Moje chaty';
		// režim Telefón alebo Desktop: na mobile predvolene Telefón, voľba sa pamätá
		setMode = function (m) {
			root.classList.toggle('mode-phone', m === 'phone');
			root.classList.toggle('mode-desktop', m !== 'phone');
			// telefón: horný riadok (logo, aplikácia, môj účet, nastavenia) je navrchu ľavého menu ☰, chat má viac miesta
			var tp = root.querySelector('.myc-top'), sd = root.querySelector('.myc-side'), sh = root.querySelector('.myc-shell');
			if (tp && sd && sh) {
				if (m === 'phone' && tp.parentNode !== sd) {
					sd.insertBefore(tp, sd.firstChild);
				} else if (m !== 'phone' && tp.parentNode !== root) {
					root.insertBefore(tp, sh);
				}
			}
			root.querySelectorAll('[data-mode]').forEach(function (b) {
				b.classList.toggle('on', b.dataset.mode === m);
			});
			store.set('mode', m);
		};
		var coarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 700;
		setMode(store.get('mode') || (coarse ? 'phone' : 'desktop'));
		root.querySelector('.myc-modes').addEventListener('click', function (e) {
			var b = e.target.closest('[data-mode]');
			if (b) {
				setMode(b.dataset.mode);
			}
		});
	} else {
		root.appendChild(panel);
		root.appendChild(fab);
		document.body.appendChild(root);
	}
	var regUrl = C.login ? C.login + (C.login.indexOf('?') > -1 ? '&' : '?') + 'tab=register' : '';
	function guestWelcome() {
		if (document.querySelector('.myc-gw')) {
			return;
		}
		var ov = el('div', 'myc-gw');
		ov.innerHTML = '<div class="myc-gw-c" role="dialog" aria-label="Vitaj v Hedlajner Chat"><img src="' + (C.icon || '') + '" alt="" width="64" height="64"' + (C.icon ? '' : ' hidden') + '><h2>Vitaj v Hedlajner Chat</h2>' +
			'<p>Ako hosť môžeš hneď <b>čítať verejné kanály</b> a používať <b>vysielačku na kanáloch 1 až 4</b>.</p>' +
			'<p>Po prihlásení môžeš písať, mať súkromné správy, hlasové miestnosti, všetkých 10 kanálov vysielačky a notifikácie.</p>' +
			'<a class="myc-gw-b p" href="' + C.login + '">Prihlásiť sa</a><a class="myc-gw-b" href="' + regUrl + '">Zaregistrovať sa</a><button type="button" class="myc-gw-x">Pokračovať ako hosť</button></div>';
		ov.addEventListener('click', function (e) {
			if (e.target === ov || e.target.closest('.myc-gw-x')) {
				ov.remove();
			}
		});
		document.body.appendChild(ov);
	}
	var headTitle = panel.querySelector('.myc-head b');
	// 1.0.35: v bubline je nápis „Chat“ (zoznam miestností) odkazom na celý chat (chat.hedlajner.sk)
	if (!C.app && C.appUrl) {
		headTitle.addEventListener('click', function () {
			if (headTitle.textContent === 'Chat') {
				location.href = C.appUrl;
			}
		});
	}
	var backBtn = panel.querySelector('[data-a="back"]');
	var infoBtn = panel.querySelector('[data-a="info"]');
	var findBtn = panel.querySelector('[data-a="find"]');
	var bellBtn = panel.querySelector('[data-a="bell"]');
	var onlineEl = panel.querySelector('.myc-online');
	var whoEl = panel.querySelector('.myc-who');
	var body = panel.querySelector('.myc-body');
	// prilepenie k najnovšej správe: rolovanie hore ho vypne, dole ho zapne (ResizeObserver v openRoom)
	body.addEventListener('scroll', function () {
		if (Date.now() - (S.stickAt || 0) < 800) {
			return; // tesne po otvorení miestnosti (vyprázdnenie zoznamu) nerozhoduje
		}
		// prilepenie vypne len rolovanie hore (rast obsahu – obrázky, náhľady – posúva scrollTop nahor, nie nadol)
		var top0 = body.scrollTop;
		if (body.scrollHeight - top0 - body.clientHeight < 80) {
			S.stuck = true;
		} else if (top0 < (S.lastTop || 0) - 2) {
			S.stuck = false;
		}
		S.lastTop = top0;
		downShow();
		if (top0 < body.clientHeight && typeof olderCheck === 'function') {
			olderCheck();
		}
		clearTimeout(S.posT);
		S.posT = setTimeout(savePos, 400);
	}, { passive: true });
	// tlačidlo ⬇ na koniec konverzácie (keď nie som dole), s počtom nových správ pod ním
	var downB = el('button', 'myc-down');
	downB.type = 'button';
	downB.title = 'Na najnovšie správy';
	downB.setAttribute('aria-label', 'Na najnovšie správy');
	downB.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M12 5v13M6 12l6 6 6-6"/></svg><em></em>';
	panel.appendChild(downB);
	var downShow = function () {
		var on = !!msgList && !S.set && body.scrollHeight - body.scrollTop - body.clientHeight > 200;
		if (!on) {
			S.newBelow = 0;
		}
		downB.classList.toggle('on', on);
		downB.style.bottom = (foot.offsetHeight + 14) + 'px';
		downB.querySelector('em').textContent = S.newBelow ? (S.newBelow > 99 ? '99+' : String(S.newBelow)) : '';
	};
	downB.addEventListener('click', function () {
		S.newBelow = 0;
		S.stuck = true;
		body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
		setTimeout(downShow, 450);
	});
	// kde som v miestnosti skončil: prvá viditeľná správa a jej posun (alebo „dole“); pamätá sa v prehliadači
	var scrollPos = (function () {
		try {
			return JSON.parse(store.get('scrollpos') || '{}') || {};
		} catch (e) {
			return {};
		}
	})();
	var savePos = function () {
		if (!msgList || S.set || !S.room || !S.last) {
			return;
		}
		var p;
		if (body.scrollHeight - body.scrollTop - body.clientHeight < 80) {
			p = { b: 1 };
		} else {
			var top = body.getBoundingClientRect().top;
			var rows = msgList.querySelectorAll('.myc-m[data-id]');
			for (var i = 0; i < rows.length; i++) {
				var rb = rows[i].getBoundingClientRect();
				if (rb.bottom > top + 4) {
					p = { id: +rows[i].dataset.id, off: Math.round(rb.top - top) };
					break;
				}
			}
		}
		if (!p) {
			return;
		}
		p.t = Date.now();
		scrollPos[S.room] = p;
		var ks = Object.keys(scrollPos);
		if (ks.length > 60) {
			ks.sort(function (a, b) {
				return scrollPos[a].t - scrollPos[b].t;
			}).slice(0, ks.length - 60).forEach(function (k) {
				delete scrollPos[k];
			});
		}
		store.set('scrollpos', JSON.stringify(scrollPos));
	};
	var foot = panel.querySelector('.myc-foot');
	var toastEl = panel.querySelector('.myc-toast');
	var toastT = 0;
	var toast = function (t) {
		toastEl.textContent = t;
		toastEl.classList.add('on');
		clearTimeout(toastT);
		toastT = setTimeout(function () {
			toastEl.classList.remove('on');
		}, 3500);
	};

	// 1.0.27: overovací kód pre server (nonce) vyprší po ~12–24 h – v nainštalovanej aplikácii otvorenej dlho
	// prestalo fungovať prehrávanie videí a iné akcie. Obnoví sa sám: pri chybe „neplatný nonce“, po návrate do
	// aplikácie po 4 h a každých 6 h.
	var Nonce = {
		t: Date.now(),
		p: null,
		refresh: function () {
			if (!C.ajax || !C.user) {
				return Promise.resolve(false);
			}
			if (!Nonce.p) {
				Nonce.p = fetch(C.ajax + '?action=myc_nonce', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
					return r.json();
				}).then(function (d) {
					if (d && d.nonce) {
						C.nonce = d.nonce;
						Nonce.t = Date.now();
						return true;
					}
					return false;
				}).catch(function () {
					return false;
				}).then(function (ok) {
					Nonce.p = null;
					return ok;
				});
			}
			return Nonce.p;
		},
		check: function () {
			if (Date.now() - Nonce.t > 4 * 3600000) {
				Nonce.refresh();
			}
		}
	};
	document.addEventListener('visibilitychange', function () {
		if (!document.hidden) {
			Nonce.check();
		}
	});
	setInterval(Nonce.refresh, 6 * 3600000);
	var api = function (path, opts) {
		opts = opts || {};
		var h = { Accept: 'application/json' };
		if (C.nonce) {
			h['X-WP-Nonce'] = C.nonce;
		} else if (S.guestTok) {
			h['X-MyChat-Guest'] = S.guestTok; // hosť s prezývkou
		}
		var isForm = opts.body && window.FormData && opts.body instanceof FormData;
		if (opts.body && !isForm) {
			h['Content-Type'] = 'application/json';
		}
		return fetch((path.charAt(0) === '/' ? path : C.rest + path), { method: opts.method || 'GET', credentials: 'same-origin', headers: h, body: opts.body ? (isForm ? opts.body : JSON.stringify(opts.body)) : undefined }).then(function (r) {
			return r.json().catch(function () {
				return {};
			}).then(function (d) {
				if (!r.ok && d && d.code === 'rest_cookie_invalid_nonce' && !opts._re && C.user) {
					return Nonce.refresh().then(function (ok) {
						if (!ok) {
							throw new Error('Prihlásenie vypršalo – obnov stránku.');
						}
						var o2 = {};
						Object.keys(opts).forEach(function (k) {
							o2[k] = opts[k];
						});
						o2._re = 1;
						return api(path, o2);
					});
				}
				if (!r.ok) {
					var er = new Error((d && d.message) || 'Chyba spojenia.');
					er.code = d && d.code;
					er.data = (d && d.data) || {};
					if (er.code === 'myc_xban' && typeof poll === 'function') {
						setTimeout(function () {
							poll(true); // zákaz v chate: ukáže sa obrazovka so zákazom
						}, 0);
					}
					throw er;
				}
				return d;
			});
		});
	};

	// farba a iniciály podľa mena
	var hue = function (s) {
		var h = 0;
		for (var i = 0; i < s.length; i++) {
			h = (h * 31 + s.charCodeAt(i)) % 360;
		}
		return h;
	};
	var initials = function (n) {
		var p = String(n || '?').trim().split(/\s+/);
		return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
	};
	// fotka (nahratá alebo z účtu) alebo iniciály vo farbe podľa mena; bodka stavu (preč, nerušiť)
	var avatarEl = function (u, cls) {
		var av = el('div', cls);
		if (u.av) {
			var img = document.createElement('img');
			img.src = u.av;
			img.alt = '';
			img.loading = 'lazy';
			img.referrerPolicy = 'no-referrer';
			img.onerror = function () {
				img.remove();
				av.textContent = initials(u.name);
				av.style.background = 'hsl(' + hue(u.name) + ',70%,62%)';
			};
			av.appendChild(img);
		} else {
			av.textContent = initials(u.name);
			av.style.background = 'hsl(' + hue(u.name || '?') + ',70%,62%)';
		}
		if (u.st && u.st !== 'online') {
			av.appendChild(el('span', 'myc-st st-' + u.st));
		}
		return av;
	};
	var myPrefs = function () {
		return (S.me && S.me.prefs) || {};
	};
	// zariadenia (mikrofón, reproduktor, kamera): výber sa pamätá v tomto prehliadači, spracovanie hlasu pri účte
	// úspora dát (len tento prehliadač): off (predvolené od 0.69.15) | mobile (len na mobilných dátach) | on
	var Saver = {
		mode: function () {
			return store.get('saver') || 'off'; // predvolene vypnutá (Robo 17. 11. 2026) – obrázky sa ukážu hneď aj na mobile
		},
		net: function () {
			var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
			if (!c) {
				return '';
			}
			if (c.saveData) {
				return 'save';
			}
			return c.type === 'cellular' ? 'cell' : c.type === 'wifi' || c.type === 'ethernet' ? 'wifi' : (c.effectiveType && /2g/.test(c.effectiveType) ? 'slow' : '');
		},
		on: function () {
			var m = Saver.mode();
			if (m === 'on') {
				return true;
			}
			if (m === 'off') {
				return false;
			}
			var n = Saver.net();
			return n === 'cell' || n === 'save' || n === 'slow';
		},
		// obrázok až na klik: tlačidlo, ktoré po kliknutí vloží obrázok
		img: function (make, label) {
			var b = el('button', 'myc-saveimg', '🖼 ' + (label || 'Obrázok') + ' · klikni a načítaj');
			b.type = 'button';
			b.title = 'Úspora dát: obrázok sa načíta až po kliknutí';
			b.addEventListener('click', function (e) {
				e.preventDefault();
				e.stopPropagation();
				b.replaceWith(make());
			});
			return b;
		}
	};
	var Dev = {
		md: navigator.mediaDevices,
		sinkOk: typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype,
		get: function (k) {
			return store.get('dev_' + k) || '';
		},
		set: function (k, v) {
			store.set('dev_' + k, v || '');
		},
		on: function (k) {
			var p = myPrefs();
			return p[k] === undefined ? true : !!+p[k];
		},
		list: function () {
			return Dev.md && Dev.md.enumerateDevices ? Dev.md.enumerateDevices() : Promise.resolve([]);
		},
		// nastavenie mikrofónu pre hovor aj test (prehliadač: potlačenie šumu, ozveny, automatická hlasitosť)
		audio: function () {
			var o = { echoCancellation: Dev.on('call_ec'), noiseSuppression: Dev.on('call_ns'), autoGainControl: Dev.on('call_agc') };
			if (Dev.get('mic')) {
				o.deviceId = Dev.get('mic');
			}
			return o;
		},
		sink: function (ae) {
			var s = Dev.get('spk');
			if (s && Dev.sinkOk && ae && ae.setSinkId) {
				ae.setSinkId(s).catch(function () {});
			}
		},
		stopAll: function () {
			(Dev.live || []).forEach(function (st) {
				st.getTracks().forEach(function (t) {
					t.stop();
				});
			});
			Dev.live = [];
			if (Dev.raf) {
				cancelAnimationFrame(Dev.raf);
				Dev.raf = 0;
			}
			if (Dev.ac) {
				Dev.ac.close().catch(function () {});
				Dev.ac = null;
			}
		},
		grab: function (c) {
			return Dev.md.getUserMedia(c).then(function (st) {
				Dev.live = (Dev.live || []).concat([st]);
				return st;
			});
		},
		// hlasitosť mikrofónu (0–200 %) a ostatných (0–100 %): v prehliadači, lebo závisí od zariadenia
		vol: function (k) {
			var def = k === 'annVol' ? '50' : '100'; // 1.0.56: hlásenia v hovore predvolene na polovicu (posúvač v nastaveniach)
			var v = parseInt(store.get(k) || def, 10);
			return isNaN(v) ? parseInt(def, 10) : v;
		},
		// 0.99.10: úroveň zvuku 0–100 z RMS v dB (−60 dB = 0, 0 dB = 100) – rovnaká mierka pre test aj citlivosť
		dbPc: function (d) {
			var sq = 0;
			for (var i = 0; i < d.length; i++) {
				sq += d[i] * d[i];
			}
			var rms = Math.sqrt(sq / (d.length || 1));
			return rms > 0 ? Math.max(0, Math.min(100, Math.round((20 * Math.log10(rms) + 60) / 60 * 100))) : 0;
		},
		// citlivosť mikrofónu (0 = vypnutá, mikrofón vysiela stále); pamätá si tento prehliadač
		vad: function () {
			var v = parseInt(store.get('vadTh') || '0', 10);
			return isNaN(v) ? 0 : Math.max(0, Math.min(90, v));
		},
		// stlač a hovor: kláves sa pamätá v prehliadači (predvolený medzerník, keď nepíšeš)
		pttKey: function () {
			return store.get('pttKey') || 'Space';
		},
		keyName: function (code) {
			var N = { Space: 'Medzerník', Backquote: '; (vľavo hore)', ControlLeft: 'Ľavý Ctrl', ControlRight: 'Pravý Ctrl', AltLeft: 'Ľavý Alt', AltRight: 'Pravý Alt', ShiftLeft: 'Ľavý Shift', ShiftRight: 'Pravý Shift', CapsLock: 'Caps Lock', Tab: 'Tab' };
			return N[code] || code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
		}
	};
	// zvuk novej správy (krátky tón, najviac raz za 3 s), nie pri stave Nerušiť
	var dingAt = 0;
	// zvuky správ: tóny vytvorené v prehliadači; [frekvencia, začiatok s, dĺžka s, tvar, hlasitosť]
	var SOUNDS = {
		ding: [[880, 0, 0.12, 'sine', 0.12], [1320, 0.08, 0.25, 'sine', 0.12]],
		pop: [[420, 0, 0.09, 'sine', 0.16, 900]],
		chime: [[1046, 0, 0.5, 'sine', 0.09], [1318, 0.12, 0.5, 'sine', 0.08], [1568, 0.24, 0.6, 'sine', 0.07]],
		bell: [[1760, 0, 0.9, 'triangle', 0.08], [2637, 0, 0.5, 'sine', 0.03]],
		blip: [[1200, 0, 0.06, 'square', 0.05], [1600, 0.09, 0.06, 'square', 0.05]],
		drop: [[1400, 0, 0.18, 'sine', 0.14, 500]],
		knock: [[180, 0, 0.07, 'triangle', 0.3], [180, 0.16, 0.07, 'triangle', 0.3]],
		micon: [[660, 0, 0.07, 'sine', 0.1], [990, 0.06, 0.09, 'sine', 0.1]],
		micoff: [[990, 0, 0.07, 'sine', 0.1], [660, 0.06, 0.09, 'sine', 0.1]],
	};
	// hlasitosť všetkých zvukov chatu (0–100 %, pri účte)
	var sndVol = function () {
		var p = myPrefs();
		return p.snd_vol === undefined ? 1 : Math.max(0, Math.min(100, +p.snd_vol)) / 100;
	};
	// zvuk hovoru: mute (stlmenie/zapnutie mikrofónu) alebo join (príchod a odchod), podľa nastavení
	var callSnd = function (kind, name) {
		var p = myPrefs();
		if (!p.sound || (p[kind] !== undefined && !+p[kind])) {
			return;
		}
		if (name === 'join' || name === 'leave') {
			playEvent(name);
		} else {
			playSound(name);
		}
	};
	if (C.synth && typeof C.synth === 'object') {
		Object.keys(C.synth).forEach(function (k) {
			SOUNDS[k] = C.synth[k];
		});
	}
	// zvuk udalosti: voľba používateľa, inak to, čo nastavil správca webu (tón alebo vlastný súbor, hlasitosť)
	var playEvent = function (ev, pick) {
		if (pick && pick !== 'site') {
			playSound(pick);
			return;
		}
		var x = (C.sounds || {})[ev];
		if (!x || x.s === 'none') {
			return;
		}
		var vol = x.vol === undefined ? 0.8 : x.vol / 100;
		if (x.s === 'file' && x.url) {
			try {
				var au = new Audio(x.url);
				au.volume = Math.min(1, vol * sndVol());
				au.play().catch(function () {});
			} catch (e) {}
			return;
		}
		playSound(x.s, vol / 0.8);
	};
	var playSound = function (name, vol) {
		vol = (vol === undefined ? 1 : vol) * sndVol();
		if (name === 'site') {
			playEvent('room');
			return;
		}
		var def = SOUNDS[name];
		if (!def) {
			return;
		}
		try {
			var Ctx = window.AudioContext || window.webkitAudioContext;
			S.actx = S.actx || new Ctx();
			var a = S.actx, t0 = a.currentTime + 0.01;
			def.forEach(function (n) {
				var o = a.createOscillator(), g = a.createGain(), t = t0 + n[1];
				o.type = n[3];
				o.frequency.setValueAtTime(n[0], t);
				if (n[5]) {
					o.frequency.exponentialRampToValueAtTime(n[5], t + n[2]);
				}
				g.gain.setValueAtTime(0.0001, t);
				g.gain.exponentialRampToValueAtTime(Math.max(0.0002, n[4] * vol), t + 0.01);
				g.gain.exponentialRampToValueAtTime(0.0001, t + n[2]);
				o.connect(g);
				g.connect(a.destination);
				o.start(t);
				o.stop(t + n[2] + 0.02);
			});
		} catch (e) {}
	};
	// kind: 'pm' (súkromná správa) alebo 'room' (kanál či miestnosť so zapnutým zvončekom)
	// tichý režim v nastavenom čase (napr. 22:00 – 7:00 cez polnoc)
	var quietNow = function () {
		var p = myPrefs();
		if (!+p.quiet) {
			return false;
		}
		var d = new Date();
		var n = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
		var a = p.quiet_from || '22:00', b = p.quiet_to || '07:00';
		return a <= b ? n >= a && n < b : n >= a || n < b;
	};
	var ding = function (kind) {
		var p = myPrefs();
		if (!p.sound || p.status === 'dnd' || quietNow() || Date.now() - dingAt < 3000) {
			return;
		}
		dingAt = Date.now();
		playEvent(kind === 'pm' || kind === 'reply' ? kind : 'room', kind === 'pm' || kind === 'reply' ? p.snd_pm : p.snd_room);
	};
	// zvonček: upozornenia z miestnosti alebo kanála (predvolene vypnuté; súkromné správy upozorňujú vždy)
	var bellOn = function (id) {
		return (myPrefs().bells || []).map(Number).indexOf(+id) >= 0;
	};
	var syncBell = function () {
		if (!bellBtn) {
			return;
		}
		var r = roomById(S.room);
		var show = !!(r && S.me && !S.me.guest && r.kind !== 'dm');
		bellBtn.style.display = show ? '' : 'none';
		if (show) {
			var on = bellOn(r.id);
			bellBtn.textContent = on ? '🔔' : '🔕';
			bellBtn.classList.toggle('on', on);
			bellBtn.title = on ? 'Upozornenia z tejto miestnosti sú zapnuté (klik vypne)' : 'Upozornenia z tejto miestnosti sú vypnuté (klik zapne zvuk a upozornenie pri novej správe)';
		}
	};
	var toggleBell = function () {
		var r = roomById(S.room);
		if (!r || !S.me || S.me.guest) {
			return;
		}
		var p = myPrefs();
		var list = (p.bells || []).map(Number).filter(function (x) {
			return x !== +r.id;
		});
		var on = !bellOn(r.id);
		if (on) {
			list.push(+r.id);
		}
		p.bells = list;
		syncBell();
		renderRooms(); // zvonček aj pri miestnosti v zozname
		toast(on ? '🔔 Upozornenia z miestnosti ' + r.name + ' sú zapnuté.' : '🔕 Upozornenia z miestnosti ' + r.name + ' sú vypnuté.');
		if (on) {
			playEvent('room', p.snd_room);
		}
		api('prefs', { method: 'POST', body: { bells: list } }).catch(function () {});
	};
	// hlasové kanály: hovor, video a zdieľanie obrazovky cez LiveKit (live.hedlajner.sk); hovor beží aj pri prepnutí miestnosti
	// 1.0.50: kým server nezistí odchod z hovoru (do ~30 s), nezobrazovať ma v ňom
	var voiceLeftApply = function () {
		var L = S.voiceLeft;
		if (!L || !S.voice || !S.me) {
			return;
		}
		if (Date.now() - L.t > 30000) {
			S.voiceLeft = null;
			return;
		}
		var byRoom = S.voice[L.rid];
		if (byRoom && byRoom[L.vk]) {
			byRoom[L.vk] = byRoom[L.vk].filter(function (p) {
				return +p.id !== +S.me.id;
			});
			if (!byRoom[L.vk].length) {
				delete byRoom[L.vk];
			}
		}
	};
	var Call = (function () {
		var C2 = { room: null, rid: 0, vk: '', name: '', box: null, audio: null, busy: false, deaf: false };
		// hlasitosť jednotlivých ľudí v hovore (0 až 100 %), uložená v prehliadači podľa účtu
		var vols = {};
		try {
			vols = JSON.parse(store.get('callVol') || '{}') || {};
		} catch (e) {}
		var volOf = function (id) {
			return vols[id] === undefined ? 100 : +vols[id];
		};
		// 0.99.6: zvuk zdieľanej obrazovky (hra, video) má vlastnú hlasitosť – kľúč „scr:“ + človek
		var scrVolOf = function (id) {
			return volOf('scr:' + id);
		};
		var setVol = function (p, v, scr) {
			var k = (scr ? 'scr:' : '') + p.identity;
			vols[k] = v;
			if (v === 100) {
				delete vols[k];
			}
			store.set('callVol', JSON.stringify(vols));
			try {
				p.setVolume(v / 100 * Dev.vol('volOut') / 100, scr ? window.LivekitClient.Track.Source.ScreenShareAudio : window.LivekitClient.Track.Source.Microphone);
			} catch (e) {}
		};
		// zmena celkovej hlasitosti ostatných počas hovoru
		C2.applyOut = function () {
			if (!C2.room) {
				return;
			}
			C2.room.remoteParticipants.forEach(function (p) {
				try {
					p.setVolume(volOf(p.identity) / 100 * Dev.vol('volOut') / 100);
					p.setVolume(scrVolOf(p.identity) / 100 * Dev.vol('volOut') / 100, window.LivekitClient.Track.Source.ScreenShareAudio);
				} catch (e) {}
			});
		};
		// 0.99.11: AI potlačenie šumu (RNNoise vo WebAssembly, v prehliadači) – klávesnica, myš, ventilátor, hluk; predvolene zapnuté
		var rnnBin = null;
		var rnnNode = function (ac) {
			if (!ac.audioWorklet || !window.WebAssembly || !C.rnn) {
				return Promise.reject(new Error('rnn'));
			}
			if (!rnnBin) {
				var simd = false;
				try {
					simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
				} catch (e) {}
				rnnBin = fetch(C.rnn + (simd ? 'rnnoise_simd.wasm' : 'rnnoise.wasm') + '?v=042').then(function (r) {
					if (!r.ok) {
						throw new Error('wasm');
					}
					return r.arrayBuffer();
				});
				rnnBin.catch(function () {
					rnnBin = null;
				});
			}
			return Promise.all([rnnBin, ac.audioWorklet.addModule(C.rnn + 'worklet.js?v=042')]).then(function (x) {
				// 0.99.12: mono vstup aj výstup – inak filter zapísal len ľavý kanál a ostatní počuli hlas len v jednom reproduktore
				return new AudioWorkletNode(ac, '@sapphi-red/web-noise-suppressor/rnnoise', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { maxChannels: 1, wasmBinary: x[0].slice(0) } });
			});
		};
		C2.aiNs = function () {
			return store.get('aiNs') !== '0';
		};
		// mikrofón so zosilnením (iné ako 100 %) alebo s AI potlačením šumu: vlastná stopa cez Web Audio, inak bežný mikrofón LiveKitu
		var micOn = function (lp, on) {
			var LK = window.LivekitClient;
			var g = Dev.vol('volIn');
			var ai = C2.aiNs() && !!window.AudioWorkletNode;
			// 1.0.80: Firefox – vlastné spracovanie cez Web Audio tam vie posielať ticho (iná vzorkovacia frekvencia mikrofónu, uspaný AudioContext) → bežný mikrofón
			var ff = /Firefox\//.test(navigator.userAgent);
			if (!on || ff || (g === 100 && !ai) || !LK || lp.getTrackPublication(LK.Track.Source.Microphone)) {
				return lp.setMicrophoneEnabled(on);
			}
			var c = Dev.audio();
			if (c.deviceId) {
				c.deviceId = { ideal: c.deviceId };
			}
			return Dev.md.getUserMedia({ audio: c }).then(function (st) {
				var AC = window.AudioContext || window.webkitAudioContext;
				var ac;
				try {
					ac = new AC({ sampleRate: 48000 }); // RNNoise počíta s 48 kHz
				} catch (e) {
					ac = new AC();
				}
				// 1.0.80: uspaný AudioContext = ostatní počujú ticho → zobudiť; keď sa nedá, bežný mikrofón
				var plain = function () {
					try {
						ac.close();
					} catch (e) {}
					st.getTracks().forEach(function (t) {
						t.stop();
					});
					C2.gain = null;
					return lp.setMicrophoneEnabled(true);
				};
				if (ac.state !== 'running') {
					try {
						ac.resume();
					} catch (e) {}
				}
				ac.onstatechange = function () {
					if (ac.state === 'suspended') {
						ac.resume().catch(function () {});
					}
				};
				var src;
				try {
					src = ac.createMediaStreamSource(st);
				} catch (e) {
					return plain();
				}
				var gn = ac.createGain();
				gn.gain.value = g / 100;
				var dst = ac.createMediaStreamDestination();
				dst.channelCount = 1; // hlas mono (rovnako v oboch reproduktoroch u ostatných)
				dst.channelCountMode = 'explicit';
				gn.connect(dst);
				C2.gain = { ac: ac, src: st };
				var pub = function () {
					// 1.0.80: ak sa AudioContext do 2 s nerozbehne, zvuk by nešiel → bežný mikrofón
					return new Promise(function (ok) {
						if (ac.state === 'running') {
							ok(true);
							return;
						}
						ac.resume().then(function () {
							ok(ac.state === 'running');
						}, function () {
							ok(false);
						});
						setTimeout(function () {
							ok(ac.state === 'running');
						}, 2000);
					}).then(function (run) {
						if (!run) {
							return plain();
						}
						return lp.publishTrack(dst.stream.getAudioTracks()[0], { source: LK.Track.Source.Microphone, name: 'microphone' });
					});
				};
				if (!ai || ac.sampleRate !== 48000) {
					src.connect(gn);
					return pub();
				}
				return rnnNode(ac).then(function (n) {
					src.connect(n);
					n.connect(gn);
					C2.gain.rnn = n;
					return pub();
				}, function () {
					src.connect(gn); // bez AI filtra (starší prehliadač)
					return pub();
				});
			});
		};
		var gainStop = function () {
			if (C2.gain && C2.gain.rnn) {
				try {
					C2.gain.rnn.destroy ? C2.gain.rnn.destroy() : C2.gain.rnn.port.postMessage('destroy');
				} catch (e) {}
			}
			if (C2.gain) {
				C2.gain.src.getTracks().forEach(function (t) {
					t.stop();
				});
				C2.gain.ac.close().catch(function () {});
				C2.gain = null;
			}
		};
		// mikrofón a zvuk hovoru sa pamätajú pri účte (nastavenia chatu), v prehliadači len ako záloha
		var callPref = function (k) {
			var p = myPrefs();
			// jednorazový prenos staršieho nastavenia z prehliadača do účtu
			if (store.get('callSync') !== '1' && p.call_mic !== undefined) {
				store.set('callSync', '1');
				if (store.get('callMic') === '0' && +p.call_mic) {
					callSave('call_mic', false);
				}
				if (store.get('callDeaf') === '1' && +p.call_snd) {
					callSave('call_snd', false);
				}
			}
			if (p[k] !== undefined) {
				return !!+p[k];
			}
			return store.get(k === 'call_mic' ? 'callMic' : 'callDeaf') !== (k === 'call_mic' ? '0' : '1');
		};
		var callSave = function (k, on) {
			var p = myPrefs();
			p[k] = on ? 1 : 0;
			store.set(k === 'call_mic' ? 'callMic' : 'callDeaf', k === 'call_mic' ? (on ? '1' : '0') : (on ? '0' : '1'));
			var o = {};
			o[k] = on ? 1 : 0;
			api('prefs', { method: 'POST', body: o }).catch(function () {});
		};
		// vypnutý zvuk (nepočujem ostatných): stlmí všetky prichádzajúce zvuky, pamätá sa v prehliadači
		var applyDeaf = function () {
			if (C2.audio) {
				C2.audio.querySelectorAll('audio').forEach(function (a) {
					a.muted = C2.deaf;
				});
			}
		};
		var lkP = null;
		var loadLk = function () {
			if (window.LivekitClient) {
				return Promise.resolve(window.LivekitClient);
			}
			lkP = lkP || new Promise(function (res, rej) {
				var sc = document.createElement('script');
				sc.src = C.lkJs;
				sc.onload = function () {
					window.LivekitClient ? res(window.LivekitClient) : rej(new Error('Knižnica hovoru sa nenačítala.'));
				};
				sc.onerror = function () {
					lkP = null;
					rej(new Error('Knižnica hovoru sa nenačítala, skús znova.'));
				};
				document.head.appendChild(sc);
			});
			return lkP;
		};
		var btnEl = function () {
			return panel.querySelector('[data-a="call"]');
		};
		C2.sync = function () {
			var b = btnEl();
			if (!b) {
				return;
			}
			var r = roomById(S.room);
			var show = !!(r && S.me && !S.me.guest && (r.voices || []).length);
			b.style.display = show ? '' : 'none';
			var inHere = C2.room && C2.rid === S.room;
			b.textContent = C2.busy ? '⏳ Pripájam…' : inHere ? '🚪 Odísť' : r && r.kind === 'dm' ? '📞 Hovor' : '🎙 Hlas';
			b.classList.toggle('on', !!inHere);
			b.title = inHere ? 'Odísť z hovoru' : 'Pripojiť sa do hovoru ' + (r && r.voices && r.voices[0] ? r.voices[0].n : '') + ' (mikrofón sa zapne)';
		};
		var smokeOn = function (p) {
			return !!(p && p.attributes && p.attributes.smoke && p.attributes.smoke !== '0');
		};
		var tile = function (p, LK, local) {
			var t = el('div', 'myc-tile' + (p.isSpeaking ? ' speak' : ''));
			t.dataset.sid = p.sid;
			var pub = p.getTrackPublication(LK.Track.Source.ScreenShare) || p.getTrackPublication(LK.Track.Source.Camera);
			if (pub && pub.source === LK.Track.Source.ScreenShare) {
				t.classList.add('share'); // 1.0.78
			}
			if (pub && pub.track && !pub.isMuted) {
				var v = pub.track.attach();
				v.muted = true;
				v.playsInline = true;
				if (local && pub.source === LK.Track.Source.Camera && store.get('camMirror') !== '0') {
					v.classList.add('mirror'); // 1.0.69: zrkadlenie sa dá vypnúť v Nastavení kamery
				}
				if (pub.source === LK.Track.Source.ScreenShare) {
					t.classList.add('screen');
				}
				t.appendChild(v);
				// pri zdieľaní obrazovky malý štvorec s kamerou toho istého človeka (vpravo dole na obrazovke)
				var cam = pub.source === LK.Track.Source.ScreenShare ? p.getTrackPublication(LK.Track.Source.Camera) : null;
				if (cam && cam.track && !cam.isMuted) {
					var cv = cam.track.attach();
					cv.muted = true;
					cv.playsInline = true;
					cv.className = 'myc-pip' + (local ? ' mirror' : '');
					cv.title = 'Kamera: ' + (p.name || '');
					t.appendChild(cv);
				}
			} else {
				var meta = {};
				try {
					meta = JSON.parse(p.metadata || '{}');
				} catch (e) {}
				t.appendChild(avatarEl({ name: p.name || '?', av: meta.av || '' }, 'myc-av myc-tav'));
			}
			var lab = el('span', 'myc-tname');
			lab.innerHTML = callIco('mic', !p.isMicrophoneEnabled);
			lab.firstChild.title = (local ? 'Tvoj mikrofón je ' : (p.name || '') + ' má mikrofón ') + (p.isMicrophoneEnabled ? 'zapnutý' : 'vypnutý');
			var nm = el('span', 'myc-tnm');
			nm.textContent = (p.name || '?') + (local ? ' (ja)' : '');
			lab.appendChild(nm);
			t.appendChild(lab);
			if (smokeOn(p)) {
				// 1.0.61: fajčí (AFK)
				t.classList.add('smoke');
				var sm = el('span', 'myc-tsmoke', '🚬');
				sm.title = (local ? 'Fajčíš' : (p.name || '') + ' fajčí') + ' (AFK)' + (+p.attributes.smoke > 0 ? ' – cigareta číslo ' + p.attributes.smoke : '');
				t.appendChild(sm);
			}
			// hlasitosť tohto človeka (len u mňa, pamätá sa v prehliadači)
			if (!local) {
				var vol = volOf(p.identity);
				var vb = el('button', 'myc-tvol' + (vol === 0 ? ' off' : ''));
				vb.innerHTML = callIco('spk', vol === 0);
				vb.type = 'button';
				vb.dataset.pid = p.identity || '';
				vb.title = 'Hlasitosť: ' + (p.name || '') + ' (' + vol + ' %)';
				vb.addEventListener('click', function (e) {
					e.stopPropagation();
					// 0.97.2: ponuka hlasitosti je nad všetkým (pevná pozícia pri tlačidle), dlaždica ju už neoreže
					var old = document.querySelector('.myc-volpop[data-pid="' + String(p.identity || '').replace(/"/g, '') + '"]');
					document.querySelectorAll('.myc-volpop').forEach(function (x) {
						x.remove();
					});
					if (old) {
						return;
					}
					var pop = el('div', 'myc-volpop myc-volfix' + (root.classList.contains('myc-th-light') ? ' light' : ''));
					pop.dataset.pid = p.identity || '';
					pop.addEventListener('click', function (ev) {
						ev.stopPropagation();
					});
					var lb = el('span', 'lb');
					var rg = el('input');
					rg.type = 'range';
					rg.min = 0;
					rg.max = 100;
					rg.step = 5;
					rg.value = volOf(p.identity);
					var show = function () {
						lb.textContent = (+rg.value === 0 ? '🔇 ' : '🔊 ') + rg.value + ' %';
						vb.innerHTML = callIco('spk', +rg.value === 0);
						vb.title = 'Hlasitosť: ' + (p.name || '') + ' (' + rg.value + ' %)';
						vb.classList.toggle('off', +rg.value === 0);
					};
					rg.addEventListener('input', function () {
						setVol(p, +rg.value);
						show();
					});
					var mb = el('button', '', vol === 0 ? 'Zapnúť' : 'Stlmiť');
					mb.type = 'button';
					mb.addEventListener('click', function () {
						var nv = volOf(p.identity) === 0 ? 100 : 0;
						rg.value = nv;
						setVol(p, nv);
						mb.textContent = nv === 0 ? 'Zapnúť' : 'Stlmiť';
						show();
					});
					pop.appendChild(el('b', '', (p.name || '') + (p.getTrackPublication(LK.Track.Source.ScreenShareAudio) ? ' · 🎙️ hlas' : '')));
					pop.appendChild(rg);
					pop.appendChild(lb);
					pop.appendChild(mb);
					// 0.99.6: zvuk zdieľanej obrazovky (hra, video) – vlastný posuvník
					if (p.getTrackPublication(LK.Track.Source.ScreenShareAudio)) {
						var lb2 = el('span', 'lb');
						var rg2 = el('input');
						rg2.type = 'range';
						rg2.min = 0;
						rg2.max = 100;
						rg2.step = 5;
						rg2.value = scrVolOf(p.identity);
						var show2 = function () {
							lb2.textContent = (+rg2.value === 0 ? '🔇 ' : '🔊 ') + rg2.value + ' %';
						};
						rg2.addEventListener('input', function () {
							setVol(p, +rg2.value, true);
							show2();
						});
						pop.appendChild(el('b', '', '🖥️ Zvuk obrazovky (hra, video)'));
						pop.appendChild(rg2);
						pop.appendChild(lb2);
						show2();
					}
					// 0.92.0: správca vyhodí človeka z miestnosti (hovor aj miestnosť na 10 minút)
					var kr = roomById(C2.rid);
					var kid = /^u(\d+)$/.exec(p.identity || '');
					if (S.me && S.me.admin && kr && kr.kind !== 'dm' && kid) {
						var kb = el('button', 'myc-kickb', '🚫 Vyhodiť z miestnosti');
						kb.type = 'button';
						kb.title = 'Odpojí ho z hovoru a 10 minút neuvidí miestnosť ' + (kr.name || '');
						kb.addEventListener('click', function () {
							kb.disabled = true;
							api('rooms/' + kr.id + '/kick', { method: 'POST', body: { user: +kid[1] } }).then(function (d) {
								toast('🚫 ' + d.name + ' je vyhodený z miestnosti na ' + d.min + ' minút.');
								pop.remove();
							}, function (e2) {
								toast(e2.message);
								kb.disabled = false;
							});
						});
						pop.appendChild(kb);
					}
					show();
					document.body.appendChild(pop);
					var place = function () {
						if (!vb.isConnected) {
							pop.remove();
							return;
						}
						var r = vb.getBoundingClientRect();
						var w = Math.min(260, window.innerWidth - 16);
						pop.style.width = w + 'px';
						var h = pop.offsetHeight;
						var top = r.bottom + 6;
						if (top + h > window.innerHeight - 8) {
							top = Math.max(8, r.top - h - 6); // dole nie je miesto: nad tlačidlo
						}
						pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
						pop.style.top = top + 'px';
					};
					place();
					var closeVp = function (ev) {
						if (!pop.isConnected) {
							document.removeEventListener('pointerdown', closeVp, true);
							window.removeEventListener('resize', closeVp);
							return;
						}
						if (ev && ev.target && ev.target.nodeType === 1 && (pop.contains(ev.target) || ev.target.closest('.myc-tvol'))) {
							return; // klik na tlačidlo hlasitosti rieši prepínanie samo
						}
						pop.remove();
						document.removeEventListener('pointerdown', closeVp, true);
						window.removeEventListener('resize', closeVp);
					};
					setTimeout(function () {
						document.addEventListener('pointerdown', closeVp, true);
						window.addEventListener('resize', closeVp);
					}, 0);
					var follow = setInterval(function () {
						if (!pop.isConnected) {
							clearInterval(follow);
							return;
						}
						var nb = document.querySelector('.myc-tvol[data-pid="' + pop.dataset.pid + '"]');
						if (nb && nb !== vb) {
							vb = nb; // dlaždice sa prekreslili: drží sa nového tlačidla
						}
						place();
					}, 400);
				});
				t.appendChild(vb);
			}
			// klik zväčší dlaždicu (ostatní ostanú malí vedľa), ⛶ celá obrazovka
			if (C2.fx === p.sid) {
				t.classList.add('focus');
			}
			t.title = C2.fx === p.sid ? 'Klik: zmenšiť' : 'Klik: zväčšiť';
			t.addEventListener('click', function () {
				C2.focus = C2.fx === p.sid ? '' : p.sid;
				if (C2.focus) {
					C2.box.classList.add('big');
				}
				render();
			});
			if (t.querySelector('video')) {
				var fs = el('button', 'myc-tfs', '⛶');
				fs.type = 'button';
				fs.title = 'Na celú obrazovku (Esc zavrie)';
				fs.addEventListener('click', function (e) {
					e.stopPropagation();
					var v = t.querySelector('video');
					var go = t.requestFullscreen || t.webkitRequestFullscreen;
					if (pipWin && t.ownerDocument !== document) {
						// samostatné okno Chrome nedovolí zväčšiť nad 80 % obrazovky ani na celú obrazovku – hovor sa vráti do karty a dlaždica ide na celú obrazovku tam
						var pw = pipWin;
						dockBack();
						pw.close();
						window.focus();
						if (t.requestFullscreen) {
							t.requestFullscreen().catch(function () {
								toast('Hovor je späť v karte – na celú obrazovku klikni ešte raz na ⛶.');
							});
						}
						return;
					}
					if (document.fullscreenElement) {
						document.exitFullscreen();
					} else if (go) {
						go.call(t);
					} else if (v && v.webkitEnterFullscreen) {
						v.webkitEnterFullscreen(); // iPhone
					}
				});
				t.appendChild(fs);
				if (document.pictureInPictureEnabled) {
					var pb = el('button', 'myc-tfs myc-tpip', '⧉');
					pb.type = 'button';
					pb.title = 'Oddokovať do samostatného okna (dá sa presunúť aj na iný monitor)';
					pb.addEventListener('click', function (e) {
						e.stopPropagation();
						var v = t.querySelector('video');
						if (document.pictureInPictureElement === v) {
							document.exitPictureInPicture();
						} else if (v) {
							v.requestPictureInPicture().catch(function (er) {
								toast('Samostatné okno sa nepodarilo otvoriť: ' + er.message);
							});
						}
					});
					t.appendChild(pb);
				}
			}
			return t;
		};
		var render = function () {
			if (!C2.box) {
				return;
			}
			var LK = window.LivekitClient;
			var rm = C2.room;
			C2.box.style.display = rm ? '' : 'none';
			root.classList.toggle('myc-incall', !!rm);
			if (!rm || !LK) {
				return;
			}
			var grid = C2.box.querySelector('.myc-tiles');
			var all = [rm.localParticipant].concat(Array.from(rm.remoteParticipants.values()));
			var ps = all;
			if (C2.layout === 'video') {
				var vs = all.filter(function (p) {
					return hasVid(p, LK);
				});
				ps = vs.length ? vs : all; // nikto nemá kameru: všetci
			}
			// 1.0.78: zdieľa viac ľudí naraz → všetky zdieľania vedľa seba rovnako veľké a na prvých miestach
			var shr = ps.filter(function (p) {
				return p.getTrackPublication(LK.Track.Source.ScreenShare);
			});
			var multi = shr.length > 1 && !C2.focus && C2.layout !== 'video-only';
			if (multi) {
				ps = shr.concat(ps.filter(function (p) {
					return shr.indexOf(p) < 0;
				}));
			}
			// hovoriaci veľký: zväčšený (klik), inak zdieľaná obrazovka, inak posledný, kto hovoril
			C2.fx = C2.focus;
			if (!C2.fx && !multi && C2.layout === 'speaker' && ps.length > 1) {
				var sc = ps.filter(function (p) {
					return p.getTrackPublication(LK.Track.Source.ScreenShare);
				})[0];
				var ls = ps.filter(function (p) {
					return p.sid === C2.lastSpk && p !== rm.localParticipant;
				})[0];
				C2.fx = (sc || ls || ps[1]).sid;
			}
			// dlaždica na celej obrazovke sa neprekresľuje (inak by sa celá obrazovka zavrela)
			if (!(document.fullscreenElement && grid.contains(document.fullscreenElement)) && !(document.pictureInPictureElement && grid.contains(document.pictureInPictureElement))) {
				grid.querySelectorAll('video').forEach(function (v) {
					v.srcObject = null;
				});
				grid.innerHTML = '';
				ps.forEach(function (p) {
					grid.appendChild(tile(p, LK, p === rm.localParticipant));
				});
			}
			grid.dataset.n = Math.min(ps.length, 9);
			if (C2.focus && !ps.some(function (p) {
				return p.sid === C2.focus;
			})) {
				C2.focus = '';
			}
			grid.classList.toggle('has-focus', !!C2.fx);
			grid.classList.toggle('multi-share', multi);
			grid.style.gridTemplateColumns = multi ? 'repeat(' + Math.min(shr.length, 3) * 2 + ', minmax(0, 1fr))' : ''; // 2 stĺpce na zdieľanie
			C2.box.querySelector('.myc-ctitle').textContent = (CK ? '🔐 ' : '🔊 ') + C2.name + ' · ' + all.length + (all.length === 1 ? ' človek' : all.length < 5 ? ' ľudia' : ' ľudí') + (ps.length < all.length ? ' (' + (all.length - ps.length) + ' bez kamery skrytí)' : '');
			var cb = C2.box.querySelector('[data-c="code"]');
			cb.style.display = CK && CK.code ? '' : 'none';
			cb.textContent = CK && CK.code ? '🔐 ' + CK.code : '';
			cb.title = 'Šifrovaný hovor – kód musí mať každý v hovore rovnaký (klik: viac)';
			var lay = LAYS.filter(function (x) {
				return x[0] === C2.layout;
			})[0] || LAYS[0];
			var lb2 = C2.box.querySelector('[data-c="lay"]');
			lb2.textContent = lay[1];
			lb2.title = 'Rozloženie: ' + lay[2] + ' (klik prepne)';
			var rr = roomById(C2.rid);
			C2.box.querySelector('[data-c="ring"]').style.display = rr && rr.kind !== 'dm' && (rr.kind === 'channel' || rr.e2ee) ? '' : 'none';
			C2.box.querySelector('[data-c="end"]').style.display = rr && rr.kind !== 'dm' && S.me && S.me.admin ? '' : 'none';
			var lp = rm.localParticipant;
			var set = function (a, on, t1, t0) {
				var b = C2.box.querySelector('[data-c="' + a + '"]');
				b.classList.toggle('on', !!on);
				b.title = on ? t1 : t0;
			};
			set('mic', lp.isMicrophoneEnabled, 'Mikrofón zapnutý (klik vypne)', 'Mikrofón vypnutý (klik zapne)');
			C2.box.querySelector('[data-c="mic"]').innerHTML = callIco('mic', !lp.isMicrophoneEnabled) + '<span>' + (pttOn() ? (lp.isMicrophoneEnabled ? 'Hovoríš' : 'Drž a hovor') : lp.isMicrophoneEnabled ? 'Mikrofón' : 'Mikrofón vyp.') + '</span>';
			if (pttOn()) {
				C2.box.querySelector('[data-c="mic"]').title = 'Stlač a hovor: drž toto tlačidlo alebo kláves ' + Dev.keyName(Dev.pttKey());
			}
			var db = C2.box.querySelector('[data-c="deaf"]');
			db.textContent = C2.deaf ? '🔕 Zvuk vyp.' : '🎧 Zvuk';
			db.classList.toggle('off', C2.deaf);
			db.title = C2.deaf ? 'Ostatných nepočuješ (klik zapne zvuk)' : 'Počuješ ostatných (klik vypne zvuk)';
			set('cam', lp.isCameraEnabled, 'Kamera zapnutá (klik vypne)', 'Zapnúť kameru');
			var blb = C2.box.querySelector('[data-c="bg"]');
			blb.style.display = lp.isCameraEnabled ? '' : 'none';
			set('bg', Bg.mode() !== 'none', 'Pozadie kamery: ' + ({ blur: 'rozmazané', img: 'obrázok', key: 'plátno (chroma key)' }[Bg.mode()] || '') + ' – klik otvorí výber', 'Pozadie kamery – žiadne, rozmazané, obrázok alebo plátno');
			set('scr', lp.isScreenShareEnabled, 'Zdieľaš obrazovku (klik ukončí)', 'Zdieľať obrazovku');
			set('smoke', smokeOn(lp), 'Fajčíš – ostatní vidia pri tebe 🚬 (klik vypne)', 'Idem si zapáliť – ostatní uvidia pri tebe 🚬 (AFK); mikrofón ani zvuk sa nevypnú'); // 1.0.61
			C2.box.querySelector('[data-c="snd"]').style.display = rm.canPlaybackAudio ? 'none' : '';
		};
		// kvalita zdieľania obrazovky: rozlíšenie, FPS a dátový tok (pamätá sa pri účte)
		var SCRQ = [
			['text', '📄 Ostré (text, dokumenty)', 1920, 1080, 15, 2500000, 'detail'],
			['s30', '🎬 Plynulé 30 FPS (1080p)', 1920, 1080, 30, 5000000, 'motion'],
			['s60', '🎮 Hra 60 FPS (1080p)', 1920, 1080, 60, 8000000, 'motion'],
			['max', '🚀 Max 60 FPS (1440p)', 2560, 1440, 60, 14000000, 'motion'],
			['eco', '⚡ Úsporné (720p, 30 FPS)', 1280, 720, 30, 2000000, 'motion']
		];
		var scrStart = function (q, lp, fail) {
			var Q = SCRQ.filter(function (x) {
				return x[0] === q;
			})[0] || SCRQ[0];
			// 0.99.6: zvuk aj pri zdieľaní celej obrazovky (hra) – Chrome ponúkne „Zdieľať aj systémový zvuk“;
			// restrictOwnAudio vynechá zvuk tejto stránky (hlasy z hovoru), aby sa ostatní nepočuli späť
			lp.setScreenShareEnabled(true, { audio: { restrictOwnAudio: true, suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: 'include', selfBrowserSurface: 'exclude', contentHint: Q[6], resolution: { width: Q[2], height: Q[3], frameRate: Q[4] } }, { screenShareEncoding: { maxBitrate: Q[5], maxFramerate: Q[4] }, screenShareSimulcastLayers: [], videoCodec: 'h264' }).then(function () {
				// 0.99.7: zvuk obrazovky len ak prehliadač naozaj vynechal zvuk hovoru – inak by ostatní počuli ozvenu
				var ap = lp.getTrackPublication(window.LivekitClient.Track.Source.ScreenShareAudio);
				var mt = ap && ap.track && ap.track.mediaStreamTrack;
				var st = mt && mt.getSettings ? mt.getSettings() : {};
				var tab = mt && st.displaySurface === 'browser'; // zvuk jednej karty – bez hovoru
				if (mt && !tab && st.restrictOwnAudio !== true) {
					lp.unpublishTrack(ap.track).then(function () {
						mt.stop();
						render();
					}, function () {});
					toast('🔇 Zvuk počítača sa neprenáša – tento prehliadač by do neho pridal aj hlasy z hovoru (ozvena). Obraz ide ďalej. Zvuk hry pôjde v najnovšom Chrome alebo Edge.');
				}
				if (lp.isScreenShareEnabled) {
					C2.ann.say('screen');
				}
				render();
			}, fail);
		};
		var scrMenu = function (btn, lp, fail) {
			var doc = C2.box.ownerDocument || document; // aj v samostatnom okne hovoru
			var old = doc.querySelector('.myc-scrpop');
			if (old) {
				old.remove();
				return;
			}
			var cur = myPrefs().scr_q || 'text';
			// 0.98.3: pevná pozícia pri tlačidle – keď je hovor hore, ponuka ide dole (predtým sa orezala nad oknom)
			var pop = el('div', 'myc-ttlpop myc-scrpop myc-popfix' + (root.classList.contains('myc-th-light') ? ' light' : ''));
			pop.appendChild(el('div', 'h', 'Zdieľať obrazovku v kvalite:'));
			pop.appendChild(el('small', 'myc-scrhint', '🔊 Zvuk hry: v ďalšom okne vyber „Celá obrazovka“ a zapni „Zdieľať aj systémový zvuk“. Pri zdieľaní jedného okna Windows zvuk neprenesie (iba karta prehliadača má vlastný zvuk).'));
			SCRQ.forEach(function (Q) {
				var o = el('button', Q[0] === cur ? 'on' : '');
				o.type = 'button';
				o.appendChild(document.createTextNode(Q[1]));
				o.appendChild(el('small', '', ' · ' + Q[4] + ' FPS, do ' + Math.round(Q[5] / 1e5) / 10 + ' Mbit/s'));
				o.addEventListener('click', function (e) {
					e.stopPropagation();
					pop.remove();
					var p = myPrefs();
					p.scr_q = Q[0];
					api('prefs', { method: 'POST', body: { scr_q: Q[0] } }).catch(function () {});
					scrStart(Q[0], lp, fail);
				});
				pop.appendChild(o);
			});
			doc.body.appendChild(pop);
			var vw = doc.documentElement.clientWidth || window.innerWidth;
			var vh = doc.documentElement.clientHeight || window.innerHeight;
			var r = btn.getBoundingClientRect();
			var w = Math.min(300, vw - 16);
			pop.style.width = w + 'px';
			var h = pop.offsetHeight;
			var top = r.bottom + 8; // predvolene dole
			if (top + h > vh - 8 && r.top - h - 8 >= 8) {
				top = r.top - h - 8; // dole nie je miesto, hore áno
			}
			pop.style.top = Math.max(8, top) + 'px';
			pop.style.left = Math.max(8, Math.min(vw - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
			pop.style.maxHeight = (vh - 16) + 'px';
			setTimeout(function () {
				doc.addEventListener('pointerdown', function out(e) {
					if (!pop.isConnected) {
						doc.removeEventListener('pointerdown', out, true);
						return;
					}
					if (!pop.contains(e.target) && !btn.contains(e.target)) {
						pop.remove();
						doc.removeEventListener('pointerdown', out, true);
					}
				}, true);
			}, 0);
		};
		// celý hovor do samostatného okna (Document Picture-in-Picture, Chrome a Edge); inak video samostatne
		var pipWin = null;
		var dockBack = function () {
			if (C2.box && C2.box.ownerDocument !== document) {
				panel.insertBefore(C2.box, body);
				C2.box.classList.remove('undocked');
			}
			pipWin = null;
			render();
		};
		var undock = function () {
			if (pipWin) {
				pipWin.close();
				return;
			}
			if (!window.documentPictureInPicture) {
				var v = C2.box.querySelector('.myc-tile.focus video') || C2.box.querySelector('.myc-tile.screen video') || C2.box.querySelector('.myc-tile video');
				if (v && document.pictureInPictureEnabled) {
					v.requestPictureInPicture().catch(function (er) {
						toast('Samostatné okno sa nepodarilo otvoriť: ' + er.message);
					});
				} else {
					toast('Tento prehliadač nevie oddokovať celý hovor (funguje v Chrome a Edge). Video oddokuješ tlačidlom ⧉ na dlaždici.');
				}
				return;
			}
			window.documentPictureInPicture.requestWindow({ width: 960, height: 640 }).then(function (w) {
				pipWin = w;
				w.document.title = 'Hovor · ' + C2.name;
				document.querySelectorAll('link[rel=stylesheet], style').forEach(function (n) {
					w.document.head.appendChild(n.cloneNode(true));
				});
				var rt = w.document.createElement('div');
				rt.className = root.className + ' myc-pipwin';
				rt.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;background:#050506';
				w.document.body.style.margin = '0';
				w.document.body.appendChild(rt);
				C2.box.classList.add('undocked');
				rt.appendChild(C2.box);
				w.addEventListener('pagehide', dockBack);
				render();
			}, function (er) {
				toast('Samostatné okno sa nepodarilo otvoriť: ' + er.message);
			});
		};
		var pttOn = function () {
			return !!+myPrefs().call_ptt;
		};
		var pttSet = function (on) {
			var rm = C2.room;
			if (!rm || !pttOn() || C2.ptt === on) {
				return;
			}
			C2.ptt = on;
			micOn(rm.localParticipant, on).then(render, function () {});
		};
		var typing = function (t) {
			return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
		};
		document.addEventListener('keydown', function (e) {
			if (C2.room && pttOn() && !(WT && WT.wtOpen) && !Dev.capture && e.code === Dev.pttKey() && !(typing(e.target) && (e.code === 'Space' || e.key.length === 1))) {
				e.preventDefault();
				if (!e.repeat) {
					pttSet(true);
				}
			}
		});
		document.addEventListener('keyup', function (e) {
			if (C2.room && pttOn() && e.code === Dev.pttKey()) {
				pttSet(false);
			}
		});
		window.addEventListener('blur', function () {
			pttSet(false);
		});
		// náhľad kamery pred zapnutím: najprv vidíš seba, vyberieš kameru, až potom ťa vidia ostatní
		var camPreview = function (go) {
			var ov = el('div', 'myc-camprev');
			var bx = el('div', 'bx');
			bx.appendChild(el('b', '', '📷 Náhľad kamery'));
			var vid = el('video');
			vid.autoplay = true;
			vid.muted = true;
			vid.playsInline = true;
			bx.appendChild(vid);
			var sel = el('select', 'myc-in');
			bx.appendChild(sel);
			// 1.0.70: pozadie kamery už v náhľade (rýchla voľba + Viac nastavení)
			var bgw = el('div', 'myc-cpbg');
			bx.appendChild(bgw);
			bx.appendChild(el('small', '', 'Ostatní ťa uvidia až po kliknutí na Zapnúť kameru.'));
			var bar = el('div', 'bar');
			var ok = el('button', 'myc-btn', '📷 Zapnúť kameru');
			var no = el('button', 'myc-btn myc-btn2', 'Zrušiť');
			ok.type = no.type = 'button';
			bar.appendChild(ok);
			bar.appendChild(no);
			bx.appendChild(bar);
			ov.appendChild(bx);
			document.body.appendChild(ov);
			var st = null;
			var stop = function () {
				if (st) {
					st.getTracks().forEach(function (t) {
						t.stop();
					});
					st = null;
				}
			};
			// 1.0.74: náhľad ukazuje presne to, čo uvidia ostatní – plátno (Chroma), rozmazanie aj obrázok (MediaPipe)
			var pvLt = null, pvOut = null, pvSeq = 0;
			var pvOff = function () {
				var l = pvLt;
				pvLt = null;
				pvOut = null;
				Chroma.destroy();
				return l && l.getProcessor && l.getProcessor() ? l.stopProcessor().catch(function () {}) : Promise.resolve();
			};
			var pvKey = function () {
				var raw = st && st.getVideoTracks()[0];
				var m = Bg.mode(), my = ++pvSeq;
				var show = function (tr) {
					if (my !== pvSeq) {
						return;
					}
					pvOut = tr;
					vid.srcObject = tr ? new MediaStream([tr]) : st;
					BgUi.sync();
				};
				pvOff().then(function () {
					if (!raw || my !== pvSeq) {
						return;
					}
					if (m === 'key' && Chroma.ok()) {
						return Chroma.init({ track: raw, kind: 'video' }).then(function () {
							show(Chroma.processedTrack);
						});
					}
					var LK = window.LivekitClient;
					if ((m === 'blur' || m === 'img') && LK && LK.LocalVideoTrack) {
						return blurLoad().then(function (B) {
							if (!B.supported() || my !== pvSeq) {
								return show(null);
							}
							var base = String(C.blur).replace(/\/$/, '');
							blurProc = blurProc || B.BackgroundProcessor({ mode: 'background-blur', blurRadius: 14, assetPaths: { tasksVisionFileSet: base, modelAssetPath: base + '/selfie_segmenter.tflite' } });
							var opt = m === 'img' ? { mode: 'virtual-background', imagePath: Bg.url() } : { mode: 'background-blur', blurRadius: store.get('callBlurR') === 'soft' ? 7 : 14 };
							pvLt = new LK.LocalVideoTrack(raw, undefined, true);
							return blurProc.switchTo(opt).catch(function () {}).then(function () {
								return pvLt.setProcessor(blurProc);
							}).then(function () {
								return blurProc.switchTo(opt);
							}).then(function () {
								show(blurProc.processedTrack || null);
							});
						});
					}
					show(null);
				}).catch(function () {
					show(null);
				});
			};
			var pv = {
				host: ov,
				raw: function () {
					return st ? st.getVideoTracks()[0] : null;
				},
				out: function () {
					return pvOut || (st ? st.getVideoTracks()[0] : null);
				},
				refresh: function () {
					var sig = Bg.mode() + '|' + (Bg.mode() === 'img' || Bg.mode() === 'blur' ? Bg.img() + store.get('callBlurR') : '');
					if (sig !== pv.sig) { // znova spracovať len pri zmene režimu alebo obrázka (plátno sa ladí priamo)
						pv.sig = sig;
						pvKey();
					}
					BgUi.mini(bgw, pv);
				},
				pick: function (id) {
					sel.value = id;
					start();
				},
			};
			BgUi.setPreview(pv);
			BgUi.mini(bgw, pv);
			var close = function () {
				pvSeq++;
				BgUi.setPreview(null);
				BgUi.closeDlg();
				pvOff();
				stop();
				ov.remove();
			};
			var start = function () {
				stop();
				var c = sel.value || Dev.get('cam');
				Dev.md.getUserMedia({ video: c ? { deviceId: { exact: c } } : true }).then(function (s) {
					st = s;
					vid.srcObject = s;
					camAdj.apply(s.getVideoTracks()[0]);
					pvKey();
					return Dev.list();
				}).then(function (ds) {
					var cams = ds.filter(function (x) {
						return x.kind === 'videoinput';
					});
					var curId = st && st.getVideoTracks()[0] ? st.getVideoTracks()[0].getSettings().deviceId : '';
					sel.innerHTML = '';
					cams.forEach(function (x, i) {
						var o = el('option', '', x.label || 'Kamera ' + (i + 1));
						o.value = x.deviceId;
						o.selected = x.deviceId === curId;
						sel.appendChild(o);
					});
					sel.style.display = cams.length > 1 ? '' : 'none';
				}).catch(function (er) {
					close();
					toast(er && er.name === 'NotAllowedError' ? 'Prehliadač nepovolil kameru. Povoľ ju v nastaveniach stránky.' : 'Kamera sa nezapla: ' + (er && er.message ? er.message : er));
				});
			};
			sel.addEventListener('change', start);
			no.addEventListener('click', close);
			ov.addEventListener('click', function (e) {
				if (e.target === ov) {
					close();
				}
			});
			ok.addEventListener('click', function () {
				var id = sel.value || '';
				if (id) {
					Dev.set('cam', id);
				}
				close();
				go(id);
			});
			start();
		};
		// --- šifrovaný hovor (0.67.0): súkromný rozhovor a šifrovaná miestnosť alebo kanál. Spoločný kľúč hovoru
		// vytvorí prvý v hovore, novým ho pošle zašifrovaný ich verejným kľúčom (E2E) cez dátový kanál hovoru.
		var CK = null;
		var encWanted = function (r) {
			return !!(r && (r.kind === 'dm' || r.e2ee));
		};
		var EMO = ['🐶', '🐱', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦉', '🐢', '🐍', '🐙', '🦀', '🐬', '🐳', '🦋', '🐝', '🌵', '🌲', '🌻', '🌹', '🍀', '🍁', '🍄', '🌙', '⭐', '🔥', '🌈', '❄️', '⚡', '🍎', '🍋', '🍉', '🍇', '🍓', '🥕', '🌽', '🍕', '🍩', '🎂', '☕', '⚽', '🏀', '🎸', '🎲', '🚀', '🚲', '⛵', '🏠', '🔑', '🎁', '📚', '✏️', '⏰', '💡', '🔔', '⚓'];
		var ckRaw = function (b) {
			var x = atob(b), a = new Uint8Array(x.length);
			for (var i = 0; i < x.length; i++) {
				a[i] = x.charCodeAt(i);
			}
			return a;
		};
		var ckSet = function (b64) {
			var ck = CK;
			if (!ck || ck.key === b64) {
				return Promise.resolve();
			}
			ck.key = b64;
			var raw = ckRaw(b64);
			return ck.kp.setKey(raw.buffer).then(function () {
				return ck.rm.isE2EEEnabled ? null : ck.rm.setE2EEEnabled(true);
			}).then(function () {
				return crypto.subtle.digest('SHA-256', raw);
			}).then(function (h) {
				var a = new Uint8Array(h);
				ck.code = [0, 1, 2, 3].map(function (i) {
					return EMO[a[i] % EMO.length];
				}).join('');
				if (ck.res) {
					ck.res();
					ck.res = null;
				}
				render();
			});
		};
		var ckSend = function (obj, to) {
			if (!CK) {
				return;
			}
			try {
				CK.rm.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(obj)), { reliable: true, topic: 'myc-k', destinationIdentities: to ? [to] : undefined }).catch(function () {});
			} catch (e) {}
		};
		// pošle kľúč hovoru účastníkovi p (zašifrovaný kľúčmi jeho prehliadačov)
		var ckGive = function (p) {
			var ck = CK;
			var uid = parseInt(String(p.identity).replace(/\D/g, ''), 10);
			if (!ck || !ck.key || !uid) {
				return;
			}
			api('voice/keys?room=' + ck.rid + '&v=' + encodeURIComponent(ck.vk) + '&users=' + uid).then(function (d) {
				if (!d.keys.length) {
					throw new Error('nokey');
				}
				return E2E.encrypt(0, ck.key, d);
			}).then(function (x) {
				if (CK === ck) {
					ckSend({ t: 'key', p: x.payload }, p.identity);
				}
			}, function () {});
		};
		var ckData = function (payload, p, kind, topic) {
			if (topic !== 'myc-k' || !CK || !p) {
				return;
			}
			var m;
			try {
				m = JSON.parse(new TextDecoder().decode(payload));
			} catch (e) {
				return;
			}
			if (m.t === 'req' && CK.key) {
				ckGive(p);
			} else if (m.t === 'key' && m.p) {
				var ck = CK;
				E2E.decrypt(m.p).then(function (k) {
					if (!k || CK !== ck || k === ck.key) {
						return;
					}
					var lp = ck.rm.localParticipant;
					// mám kľúč, ale iný (dvaja začali naraz): platí kľúč toho, kto je v hovore dlhšie
					if (!ck.key || (p.joinedAt && lp.joinedAt && p.joinedAt < lp.joinedAt)) {
						ckSet(k);
					}
				});
			}
		};
		// po pripojení: kľúč od ostatných, alebo nový, ak som v hovore prvý (alebo najdlhšie a nikto neodpovedá)
		var ckStart = function (rm, kp, rid, vk) {
			CK = { rm: rm, kp: kp, rid: rid, vk: vk, key: '', code: '', tries: 0, res: null, timer: 0 };
			var ck = CK;
			return new Promise(function (res, rej) {
				ck.res = res;
				var gen = function () {
					var a = crypto.getRandomValues(new Uint8Array(32)), b = '';
					for (var i = 0; i < a.length; i++) {
						b += String.fromCharCode(a[i]);
					}
					ckSet(btoa(b)).catch(rej);
				};
				var tick = function () {
					if (CK !== ck || ck.key) {
						return;
					}
					var rs = Array.from(rm.remoteParticipants.values());
					var lp = rm.localParticipant;
					if (!rs.length) {
						gen();
						return;
					}
					ck.tries++;
					if (ck.tries > 3 && rs.every(function (p) {
						return !p.joinedAt || !lp.joinedAt || lp.joinedAt <= p.joinedAt;
					})) {
						gen();
						return;
					}
					if (ck.tries > 7) {
						rej(new Error('Šifrovací kľúč hovoru neprišiel. Ostatní majú asi staršiu verziu chatu – nech obnovia stránku, potom to skús znova.'));
						return;
					}
					ckSend({ t: 'req' });
					ck.timer = setTimeout(tick, 2000);
				};
				tick();
			});
		};
		var ckStop = function () {
			if (CK) {
				clearTimeout(CK.timer);
				CK = null;
			}
		};
		// --- rozloženie videa: mriežka, hovoriaci veľký, len ľudia s kamerou (pamätá sa v prehliadači)
		var LAYS = [['grid', '▦', 'Mriežka – všetci rovnako veľkí'], ['speaker', '🗣', 'Hovoriaci veľký, ostatní malí'], ['video', '📷', 'Len ľudia so zapnutou kamerou alebo obrazovkou']];
		C2.layout = store.get('callLay') || 'grid';
		C2.lastSpk = '';
		var spkT = 0;
		var hasVid = function (p, LK) {
			var pub = p.getTrackPublication(LK.Track.Source.ScreenShare) || p.getTrackPublication(LK.Track.Source.Camera);
			return !!(pub && pub.track && !pub.isMuted);
		};
		// --- rozmazanie pozadia kamery (MediaPipe v prehliadači, nič nejde von); voľba sa pamätá v prehliadači
		var blurP = null, blurProc = null;
		var blurLoad = function () {
			if (window.MycBlur) {
				return Promise.resolve(window.MycBlur);
			}
			blurP = blurP || new Promise(function (res, rej) {
				var sc = document.createElement('script');
				sc.src = C.blur + 'myc-blur.js?ver=0.8.3';
				sc.onload = function () {
					window.MycBlur ? res(window.MycBlur) : rej(new Error('Rozmazanie pozadia sa nenačítalo.'));
				};
				sc.onerror = function () {
					blurP = null;
					rej(new Error('Rozmazanie pozadia sa nenačítalo, skús znova.'));
				};
				document.head.appendChild(sc);
			});
			return blurP;
		};
		var blurOn = function () {
			return store.get('callBlur') === '1';
		};
		var camTrack = function () {
			var LK = window.LivekitClient;
			var pub = C2.room && LK ? C2.room.localParticipant.getTrackPublication(LK.Track.Source.Camera) : null;
			return pub && pub.track ? pub.track : null;
		};
		var blurApply = function () {
			var t = camTrack();
			if (!t) {
				return Promise.resolve();
			}
			if (!blurOn()) {
				return t.getProcessor && t.getProcessor() ? t.stopProcessor() : Promise.resolve();
			}
			return blurLoad().then(function (B) {
				if (!B.supported()) {
					store.set('callBlur', '0');
					throw new Error('Tento prehliadač nevie rozmazať pozadie.');
				}
				var base = String(C.blur).replace(/\/$/, '');
				blurProc = blurProc || B.BackgroundProcessor({ mode: 'background-blur', blurRadius: 14, assetPaths: { tasksVisionFileSet: base, modelAssetPath: base + '/selfie_segmenter.tflite' } });
				var t2 = camTrack();
				return t2 && !(t2.getProcessor && t2.getProcessor()) ? t2.setProcessor(blurProc) : null;
			}).then(render);
		};
		// --- 1.0.69: pozadie kamery (Robo 22. 12. 2026) – žiadne / rozmazané / obrázok / plátno (chroma key).
		// Všetko sa spracúva len v tomto prehliadači, voľby sa pamätajú v ňom. Rýchla ponuka v lište hovoru (🖼),
		// podrobné okno s kartami Pozadie / Chroma key / Kamera.
		var BGS = [['kancelaria', 'Kancelária'], ['zapad', 'Západ slnka'], ['obloha', 'Obloha'], ['les', 'Les'], ['fialova', 'Fialová'], ['studio', 'Štúdio'], ['hedlajner', 'Hedlajner'], ['mesto', 'Mesto v noci']];
		var bgBase = String(C.blur || '').replace(/blur\/?$/, 'bg/');
		var bgEsc = function (v) {
			return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
				return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
			});
		};
		var jget = function (k, d) {
			try {
				var v = JSON.parse(store.get(k) || 'null');
				return v == null ? d : v;
			} catch (e) {
				return d;
			}
		};
		var Bg = {
			mode: function () {
				return store.get('callBg') || (store.get('callBlur') === '1' ? 'blur' : 'none');
			},
			img: function () {
				return store.get('callBgImg') || 'p:kancelaria';
			},
			ups: function () {
				return jget('callBgUp', []);
			},
			url: function (id) {
				id = id || Bg.img();
				if (id.indexOf('p:') === 0) {
					return bgBase + id.slice(2) + '.jpg';
				}
				var u = Bg.ups().filter(function (x) {
					return x.id === id;
				})[0];
				return u ? u.d : bgBase + 'kancelaria.jpg';
			},
			key: function () {
				var d = { c: '#16a34a', sim: 60, soft: 25, spill: 20, bri: 50 };
				var o = jget('callKey', {});
				Object.keys(o || {}).forEach(function (k) {
					d[k] = o[k];
				});
				return d;
			},
			setKey: function (o) {
				var k = Bg.key();
				Object.keys(o).forEach(function (x) {
					k[x] = o[x];
				});
				store.set('callKey', JSON.stringify(k));
				Chroma.cfg();
			},
			use: function (id) {
				store.set('callBgImg', id);
				var r = jget('callBgRec', []).filter(function (x) {
					return x !== id;
				});
				r.unshift(id);
				store.set('callBgRec', JSON.stringify(r.slice(0, 4)));
			},
			recent: function () {
				var r = jget('callBgRec', []);
				BGS.forEach(function (b) {
					if (r.length < 4 && r.indexOf('p:' + b[0]) < 0) {
						r.push('p:' + b[0]);
					}
				});
				return r.slice(0, 4);
			},
		};
		// chroma key: vlastný procesor pre LiveKit (WebGL) – farba plátna sa nahradí obrázkom
		var Chroma = (function () {
			var V = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*0.5+0.5,0.5-p.y*0.5);gl_Position=vec4(p,0.0,1.0);}';
			var F = 'precision mediump float;varying vec2 uv;uniform sampler2D cam;uniform sampler2D bg;uniform vec3 key;uniform float sim;uniform float soft;uniform float spill;uniform float bri;uniform vec2 bs;' +
				'vec2 cc(vec3 c){return vec2(dot(c,vec3(-0.169,-0.331,0.5)),dot(c,vec3(0.5,-0.419,-0.081)));}' +
				'void main(){vec4 c=texture2D(cam,uv);float d=distance(cc(c.rgb),cc(key));float b=d-sim;' +
				'float m=pow(clamp(b/soft,0.0,1.0),1.5);float s=pow(clamp(b/spill,0.0,1.0),1.5);float l=dot(c.rgb,vec3(0.2126,0.7152,0.0722));' +
				'vec3 f=mix(vec3(l),c.rgb,s);vec3 g=texture2D(bg,(uv-0.5)*bs+0.5).rgb*bri;gl_FragColor=vec4(mix(g,f,m),1.0);}';
			var st = null;
			var hex = function (h) {
				var n = parseInt(String(h).replace('#', ''), 16) || 0;
				return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
			};
			var setup = function (cv) {
				var gl = cv.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true });
				if (!gl) {
					throw new Error('Prehliadač nevie WebGL – plátno (chroma key) nejde.');
				}
				var sh = function (t, s) {
					var o = gl.createShader(t);
					gl.shaderSource(o, s);
					gl.compileShader(o);
					return o;
				};
				var pr = gl.createProgram();
				gl.attachShader(pr, sh(gl.VERTEX_SHADER, V));
				gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, F));
				gl.linkProgram(pr);
				gl.useProgram(pr);
				var bf = gl.createBuffer();
				gl.bindBuffer(gl.ARRAY_BUFFER, bf);
				gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
				var pl = gl.getAttribLocation(pr, 'p');
				gl.enableVertexAttribArray(pl);
				gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);
				var tex = function (i) {
					var t = gl.createTexture();
					gl.activeTexture(gl.TEXTURE0 + i);
					gl.bindTexture(gl.TEXTURE_2D, t);
					['TEXTURE_WRAP_S', 'TEXTURE_WRAP_T'].forEach(function (w) {
						gl.texParameteri(gl.TEXTURE_2D, gl[w], gl.CLAMP_TO_EDGE);
					});
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
					gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([20, 20, 24, 255]));
					return t;
				};
				var u = {};
				['cam', 'bg', 'key', 'sim', 'soft', 'spill', 'bri', 'bs'].forEach(function (n) {
					u[n] = gl.getUniformLocation(pr, n);
				});
				return { gl: gl, tCam: tex(0), tBg: tex(1), u: u, bw: 1, bh: 1 };
			};
			var apply = function () {
				if (!st || !st.g) {
					return;
				}
				var k = Bg.key(), g = st.g, gl = g.gl;
				gl.uniform1i(g.u.cam, 0);
				gl.uniform1i(g.u.bg, 1);
				gl.uniform3fv(g.u.key, hex(k.c));
				gl.uniform1f(g.u.sim, 0.04 + k.sim * 0.0036);
				gl.uniform1f(g.u.soft, 0.005 + k.soft * 0.003);
				gl.uniform1f(g.u.spill, 0.01 + k.spill * 0.004);
				gl.uniform1f(g.u.bri, 0.5 + k.bri / 100);
				var ca = (st.w / st.h) || 1.7778, ba = (g.bw / g.bh) || 1.7778; // obrázok „cover“
				gl.uniform2f(g.u.bs, ca > ba ? 1 : ca / ba, ca > ba ? ba / ca : 1);
			};
			var loadBg = function () {
				if (!st) {
					return;
				}
				var url = Bg.url(), my = st;
				var im = new Image();
				im.crossOrigin = 'anonymous';
				im.onload = function () {
					if (st !== my || !st.g) {
						return;
					}
					var gl = st.g.gl;
					gl.activeTexture(gl.TEXTURE1);
					gl.bindTexture(gl.TEXTURE_2D, st.g.tBg);
					gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
					st.g.bw = im.naturalWidth;
					st.g.bh = im.naturalHeight;
					st.bgUrl = url;
					apply();
				};
				im.src = url;
			};
			var draw = function (src, w, h) {
				var g = st.g, gl = g.gl;
				if (st.cv.width !== w || st.cv.height !== h) {
					st.cv.width = w;
					st.cv.height = h;
					st.w = w;
					st.h = h;
					apply();
				}
				gl.viewport(0, 0, w, h);
				gl.activeTexture(gl.TEXTURE0);
				gl.bindTexture(gl.TEXTURE_2D, g.tCam);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
				gl.drawArrays(gl.TRIANGLES, 0, 6);
			};
			var stop = function () {
				if (!st) {
					return;
				}
				st.dead = true;
				try {
					st.out && st.out.stop();
				} catch (e) {}
				try {
					st.vid && (st.vid.srcObject = null);
				} catch (e) {}
				st = null;
			};
			var start = function (o) {
				stop();
				var my = st = { dead: false, w: 1280, h: 720 };
				var tr = o.track;
				// Chrome/Edge: spracovanie po snímkach (beží aj na pozadí karty); inde cez video + canvas
				if (window.MediaStreamTrackProcessor && window.MediaStreamTrackGenerator && window.VideoFrame) {
					my.cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1280, 720) : document.createElement('canvas');
					my.g = setup(my.cv);
					var gen = new window.MediaStreamTrackGenerator({ kind: 'video' });
					var proc = new window.MediaStreamTrackProcessor({ track: tr });
					my.out = gen;
					proc.readable.pipeThrough(new TransformStream({
						transform: function (fr, ctl) {
							if (my.dead) {
								fr.close();
								return;
							}
							try {
								draw(fr, fr.displayWidth, fr.displayHeight);
								ctl.enqueue(new window.VideoFrame(my.cv, { timestamp: fr.timestamp }));
							} catch (e) {
								ctl.enqueue(fr.clone());
							}
							fr.close();
						},
					})).pipeTo(gen.writable).catch(function () {});
					api.processedTrack = gen;
					apply();
					loadBg();
					return Promise.resolve();
				}
				my.cv = document.createElement('canvas');
				my.g = setup(my.cv);
				my.vid = document.createElement('video');
				my.vid.muted = true;
				my.vid.playsInline = true;
				my.vid.srcObject = new MediaStream([tr]);
				return my.vid.play().then(function () {
					var cs = my.cv.captureStream(30);
					my.out = cs.getVideoTracks()[0];
					api.processedTrack = my.out;
					apply();
					loadBg();
					var tick = function () {
						if (my.dead) {
							return;
						}
						if (my.vid.videoWidth) {
							draw(my.vid, my.vid.videoWidth, my.vid.videoHeight);
						}
						if (my.vid.requestVideoFrameCallback) {
							my.vid.requestVideoFrameCallback(tick);
						} else {
							setTimeout(tick, 33);
						}
					};
					tick();
				});
			};
			var api = {
				name: 'myc-chroma',
				processedTrack: undefined,
				init: function (o) {
					return start(o);
				},
				restart: function (o) {
					return start(o);
				},
				destroy: function () {
					stop();
					api.processedTrack = undefined;
					return Promise.resolve();
				},
				cfg: function () {
					apply();
					if (st && st.bgUrl !== Bg.url()) {
						loadBg();
					}
				},
				ok: function () {
					try {
						return !!document.createElement('canvas').getContext('webgl');
					} catch (e) {
						return false;
					}
				},
			};
			return api;
		})();
		// použitie zvoleného režimu na kameru (rozmazanie a obrázok cez MediaPipe, plátno cez Chroma)
		var bgBusy = Promise.resolve();
		// 1.0.72: úsporná kamera – s pozadím (rozmazanie, obrázok, plátno) menší obraz a menej snímok, pri zdieľaní
		// obrazovky ešte menej; spracovanie pozadia tak nezaberie procesor potrebný na zdieľanie (inak prenos seká)
		var camPerf = function () {
			var t = camTrack();
			var mt = t && t.mediaStreamTrack;
			if (!mt || !mt.applyConstraints) {
				return;
			}
			var LK = window.LivekitClient;
			var lp = C2.room ? C2.room.localParticipant : null;
			var sharing = !!(lp && LK && lp.getTrackPublication(LK.Track.Source.ScreenShare));
			var bg = Bg.mode() !== 'none';
			if (!t._mycOrig) {
				var s0 = mt.getSettings ? mt.getSettings() : {};
				t._mycOrig = { width: s0.width || 1280, height: s0.height || 720, frameRate: s0.frameRate || 30 };
			}
			var o = t._mycOrig;
			var w = Math.min(o.width, bg ? (sharing ? 640 : 960) : (sharing ? 960 : o.width));
			var fps = Math.min(o.frameRate, bg ? (sharing ? 15 : 24) : (sharing ? 20 : o.frameRate));
			var want = { width: { ideal: w }, height: { ideal: Math.round(w * o.height / o.width) }, frameRate: { ideal: fps, max: fps } };
			var k = w + 'x' + fps;
			if (t._mycPerf === k) {
				return;
			}
			t._mycPerf = k;
			return mt.applyConstraints(want).catch(function () {});
		};
		var bgApply = function () {
			bgBusy = bgBusy.catch(function () {}).then(function () {
				var t = camTrack();
				if (!t) {
					return null;
				}
				return Promise.resolve(camPerf()).then(function () {
					return t;
				});
			}).then(function (t) {
				if (!t) {
					return null;
				}
				var m = Bg.mode(), cur = t.getProcessor ? t.getProcessor() : null;
				if (m === 'none') {
					return cur ? t.stopProcessor() : null;
				}
				if (m === 'key') {
					if (!Chroma.ok()) {
						store.set('callBg', 'none');
						throw new Error('Tento prehliadač nevie plátno (chroma key).');
					}
					Chroma.cfg();
					return cur === Chroma ? null : t.setProcessor(Chroma);
				}
				return blurLoad().then(function (B) {
					if (!B.supported()) {
						store.set('callBg', 'none');
						throw new Error('Tento prehliadač nevie meniť pozadie kamery.');
					}
					var base = String(C.blur).replace(/\/$/, '');
					blurProc = blurProc || B.BackgroundProcessor({ mode: 'background-blur', blurRadius: 14, assetPaths: { tasksVisionFileSet: base, modelAssetPath: base + '/selfie_segmenter.tflite' } });
					var opt = m === 'img' ? { mode: 'virtual-background', imagePath: Bg.url() } : { mode: 'background-blur', blurRadius: store.get('callBlurR') === 'soft' ? 7 : 14 };
					var t2 = camTrack();
					if (!t2) {
						return null;
					}
					if ((t2.getProcessor && t2.getProcessor()) === blurProc) {
						return blurProc.switchTo(opt);
					}
					return blurProc.switchTo(opt).catch(function () {}).then(function () {
						return t2.setProcessor(blurProc);
					}).then(function () {
						return blurProc.switchTo(opt);
					});
				});
			}).then(function () {
				render();
				BgUi.sync();
			});
			return bgBusy;
		};
		var bgSet = function (m, img) {
			store.set('callBg', m);
			store.set('callBlur', m === 'blur' ? '1' : '0');
			if (img) {
				Bg.use(img);
			}
			return bgApply().catch(function (er) {
				toast('🖼 ' + (er && er.message ? er.message : er));
				render();
			});
		};
		// vlastný obrázok: zmenší sa na 1280×720 a uloží v tomto prehliadači (najviac 4)
		var bgUpload = function (file) {
			return new Promise(function (res, rej) {
				if (!file || !/^image\//.test(file.type)) {
					return rej(new Error('Vyber obrázok (JPG, PNG, WebP).'));
				}
				var im = new Image();
				var ur = URL.createObjectURL(file);
				im.onload = function () {
					var cv = document.createElement('canvas');
					cv.width = 1280;
					cv.height = 720;
					var s = Math.max(1280 / im.naturalWidth, 720 / im.naturalHeight);
					var w = im.naturalWidth * s, h = im.naturalHeight * s;
					cv.getContext('2d').drawImage(im, (1280 - w) / 2, (720 - h) / 2, w, h);
					URL.revokeObjectURL(ur);
					var it = { id: 'u:' + Date.now().toString(36), d: cv.toDataURL('image/jpeg', 0.82) };
					var ups = Bg.ups();
					ups.unshift(it);
					ups = ups.slice(0, 4);
					store.set('callBgUp', JSON.stringify(ups));
					if (!Bg.ups().length) {
						return rej(new Error('Obrázok sa nezmestil do pamäte prehliadača.'));
					}
					res(it.id);
				};
				im.onerror = function () {
					URL.revokeObjectURL(ur);
					rej(new Error('Obrázok sa nedá otvoriť.'));
				};
				im.src = ur;
			});
		};
		// 1.0.73: nastavenia obrazu kamery (jas, kontrast, sýtosť, ostrosť, expozícia, vyváženie bielej, zaostrenie, priblíženie)
		// – priamo v kamere cez applyConstraints, len čo kamera ponúka; pamätá sa pre každú kameru v tomto prehliadači
		var CAMK = [['brightness', 'Jas'], ['contrast', 'Kontrast'], ['saturation', 'Sýtosť'], ['sharpness', 'Ostrosť'], ['exposureCompensation', 'Expozícia'], ['exposureTime', 'Čas expozície'], ['colorTemperature', 'Teplota farieb'], ['focusDistance', 'Zaostrenie'], ['zoom', 'Priblíženie'], ['pan', 'Posun vodorovne'], ['tilt', 'Posun zvisle']];
		var CAMA = [['whiteBalanceMode', 'Vyváženie bielej automaticky', 'colorTemperature'], ['exposureMode', 'Expozícia automaticky', 'exposureTime'], ['focusMode', 'Zaostrenie automaticky', 'focusDistance']];
		var camAdj = {
			id: function (tr) {
				var st0 = tr && tr.getSettings ? tr.getSettings() : {};
				return String(st0.deviceId || 'cam').slice(0, 64);
			},
			all: function () {
				return jget('camAdj', {}) || {};
			},
			get: function (tr) {
				return camAdj.all()[camAdj.id(tr)] || {};
			},
			save: function (tr, k, v) {
				var a = camAdj.all(), id = camAdj.id(tr);
				a[id] = a[id] || {};
				if (v === null) {
					delete a[id][k];
				} else {
					a[id][k] = v;
				}
				store.set('camAdj', JSON.stringify(a));
			},
			set: function (tr, o) {
				if (!tr || !tr.applyConstraints) {
					return Promise.resolve();
				}
				return tr.applyConstraints({ advanced: [o] }).catch(function () {});
			},
			apply: function (tr) { // uložené hodnoty na kameru (náhľad aj hovor)
				if (!tr || !tr.getCapabilities) {
					return Promise.resolve();
				}
				var caps = tr.getCapabilities(), v = camAdj.get(tr), o = {};
				Object.keys(v).forEach(function (k) {
					if (caps[k] !== undefined) {
						o[k] = v[k];
					}
				});
				CAMA.forEach(function (m) { // najprv režim (ručne), potom hodnota
					if (o[m[0]] && caps[m[0]]) {
						camAdj.set(tr, (function () {
							var x = {};
							x[m[0]] = o[m[0]];
							return x;
						})());
					}
				});
				return Object.keys(o).length ? camAdj.set(tr, o) : Promise.resolve();
			},
			reset: function (tr) {
				var a = camAdj.all();
				delete a[camAdj.id(tr)];
				store.set('camAdj', JSON.stringify(a));
				var caps = tr && tr.getCapabilities ? tr.getCapabilities() : {}, o = {};
				CAMA.forEach(function (m) {
					if (caps[m[0]] && caps[m[0]].indexOf('continuous') >= 0) {
						o[m[0]] = 'continuous';
					}
				});
				CAMK.forEach(function (k) {
					var c = caps[k[0]];
					if (c && typeof c.min === 'number' && k[0] !== 'exposureTime' && k[0] !== 'colorTemperature' && k[0] !== 'focusDistance') {
						o[k[0]] = k[0] === 'zoom' || k[0] === 'exposureCompensation' || k[0] === 'pan' || k[0] === 'tilt' ? (k[0] === 'zoom' ? c.min : Math.max(c.min, Math.min(c.max, 0))) : Math.round((c.min + c.max) / 2 / (c.step || 1)) * (c.step || 1);
					}
				});
				return camAdj.set(tr, o);
			},
			html: function (tr) {
				if (!tr || !tr.getCapabilities) {
					return '<p class="myc-bgnote">Zapni kameru, aby sa dali nastaviť jas, kontrast a ďalšie.</p>';
				}
				var caps = tr.getCapabilities(), st0 = tr.getSettings(), h = '';
				CAMA.forEach(function (m) {
					var c = caps[m[0]];
					if (c && c.indexOf('manual') >= 0 && (c.indexOf('continuous') >= 0 || c.indexOf('single-shot') >= 0)) {
						h += '<label class="myc-bgrow">' + m[1] + '<input type="checkbox" data-camauto="' + m[0] + '"' + (st0[m[0]] !== 'manual' ? ' checked' : '') + '></label>';
					}
				});
				CAMK.forEach(function (k) {
					var c = caps[k[0]];
					if (!c || typeof c.min !== 'number' || !(c.max > c.min)) {
						return;
					}
					var dep = CAMA.filter(function (m) {
						return m[2] === k[0];
					})[0];
					var off = dep && st0[dep[0]] && st0[dep[0]] !== 'manual';
					var v = st0[k[0]] !== undefined ? st0[k[0]] : c.min;
					h += '<label class="myc-bgsl"' + (off ? ' style="opacity:.45" title="Najprv vypni „automaticky“"' : '') + '>' + k[1] + '<input type="range" min="' + c.min + '" max="' + c.max + '" step="' + (c.step || 1) + '" value="' + v + '" data-camk="' + k[0] + '"' + (off ? ' disabled' : '') + '><i>' + (Math.round(v * 100) / 100) + '</i></label>';
				});
				return h ? '<span>Obraz kamery</span>' + h + '<button type="button" class="myc-bgwide" data-camreset="1">Obnoviť pôvodné nastavenie kamery</button>' : '<p class="myc-bgnote">Táto kamera v prehliadači nedovoľuje meniť jas ani iné nastavenia obrazu.</p>';
			},
		};
		var BgUi = (function () {
			var pop = null, dlg = null, tab = 'bg';
			var MODES = [['none', 'Žiadne'], ['blur', 'Rozmazať'], ['img', 'Obrázok'], ['key', 'Plátno']];
			var host = function () {
				if (pv && pv.host) {
					return pv.host;
				}
				return C2.box ? (C2.box.closest('.myc-panel') || C2.box.parentElement) : document.body;
			};
			var close = function () {
				if (pop) {
					pop.remove();
					pop = null;
				}
			};
			var thumbs = function (ids, cur) {
				return ids.map(function (id) {
					return '<button type="button" class="myc-bgt' + (id === cur ? ' on' : '') + '" data-bgimg="' + bgEsc(id) + '" style="background-image:url(\'' + bgEsc(Bg.url(id)) + '\')" title="' + bgEsc(id.indexOf('p:') === 0 ? (BGS.filter(function (b) {
					return 'p:' + b[0] === id;
				})[0] || ['', ''])[1] : 'Vlastný obrázok') + '"></button>';
				}).join('');
			};
			var modes = function (m) {
				return MODES.map(function (x) {
					return '<button type="button" class="myc-bgm' + (x[0] === m ? ' on' : '') + '" data-bgmode="' + x[0] + '">' + x[1] + '</button>';
				}).join('');
			};
			var open = function (btn) {
				if (pop) {
					return close();
				}
				var h = host();
				pop = el('div', 'myc-bgpop');
				pop.innerHTML = '<b>Pozadie kamery</b><div class="myc-bgms">' + modes(Bg.mode()) + '</div><span>Naposledy použité</span><div class="myc-bgts">' + thumbs(Bg.recent(), Bg.mode() === 'img' || Bg.mode() === 'key' ? Bg.img() : '') + '</div><button type="button" class="myc-bgmore" data-bgmore="1">Viac nastavení (plátno, vlastný obrázok)…</button><button type="button" class="myc-bgmore" data-bgcamset="1">Nastavenia kamery (jas, kontrast…)</button>';
				h.appendChild(pop);
				var br = btn.getBoundingClientRect(), hr = h.getBoundingClientRect();
				pop.style.top = Math.round(br.bottom - hr.top + 6) + 'px';
				pop.style.left = Math.round(Math.max(8, Math.min(br.left - hr.left - 120, hr.width - pop.offsetWidth - 8))) + 'px';
				pop.addEventListener('click', onClick);
			};
			var onClick = function (e) {
				var b = e.target.closest('button');
				if (!b) {
					return;
				}
				if (b.dataset.bgmode) {
					var m = b.dataset.bgmode;
					if (m === 'key' && !store.get('callKey')) {
						close();
						tab = 'key';
						bgSet('key');
						return openDlg();
					}
					bgSet(m);
				} else if (b.dataset.bgimg) {
					bgSet(Bg.mode() === 'key' ? 'key' : 'img', b.dataset.bgimg);
				} else if (b.dataset.bgmore || b.dataset.bgcamset) {
					close();
					tab = b.dataset.bgcamset ? 'cam' : tab;
					openDlg();
				} else if (b.dataset.bgtab) {
					tab = b.dataset.bgtab;
					drawDlg();
				} else if (b.dataset.bgkc) {
					Bg.setKey({ c: b.dataset.bgkc });
					keyOn();
					drawDlg();
				} else if (b.dataset.bgauto) {
					autoKey();
				} else if (b.dataset.bgpick) {
					dlg.classList.add('picking');
					toast('Klikni do obrazu z kamery na plátno.');
				} else if (b.dataset.bgup) {
					dlg.querySelector('input[type=file]').click();
				} else if (b.dataset.bgdel) {
					store.set('callBgUp', JSON.stringify(Bg.ups().filter(function (x) {
						return x.id !== b.dataset.bgdel;
					})));
					drawDlg();
				} else if (b.dataset.bgclose) {
					closeDlg();
				} else if (b.dataset.camreset) {
					camAdj.reset(camVid()).then(function () {
						setTimeout(drawDlg, 150);
						toast('Kamera má pôvodné nastavenie.');
					});
				}
			};
			var pv = null; // 1.0.70: náhľad pred zapnutím kamery
			var camVid = function () {
				if (pv) {
					return pv.raw();
				}
				var t = camTrack();
				return t ? t.mediaStreamTrack : null;
			};
			var outVid = function () {
				if (pv) {
					return pv.out();
				}
				var t = camTrack();
				var p = t && t.getProcessor ? t.getProcessor() : null;
				return p && p.processedTrack ? p.processedTrack : (t ? t.mediaStreamTrack : null);
			};
			var setVid = function (v, tr) {
				if (!v) {
					return;
				}
				var cur = v.srcObject && v.srcObject.getVideoTracks()[0];
				if (cur !== tr) {
					v.srcObject = tr ? new MediaStream([tr]) : null;
					if (tr) {
						v.play().catch(function () {});
					}
				}
			};
			var keyOn = function () { // 1.0.74: ladenie plátna ho rovno zapne
				if (Bg.mode() !== 'key') {
					bgSet('key');
				}
			};
			var autoKey = function () {
				var v = dlg && dlg.querySelector('video.raw');
				if (!v || !v.videoWidth) {
					return toast('Najprv zapni kameru.');
				}
				var cv = document.createElement('canvas');
				cv.width = 64;
				cv.height = 36;
				var x = cv.getContext('2d');
				x.drawImage(v, 0, 0, 64, 36);
				var d = x.getImageData(0, 0, 64, 36).data, r = 0, g = 0, bl = 0, n = 0;
				for (var yy = 0; yy < 36; yy++) {
					for (var xx = 0; xx < 64; xx++) {
						if (yy < 8 || xx < 8 || xx > 55) { // okraje obrazu = plátno
							var i = (yy * 64 + xx) * 4;
							r += d[i];
							g += d[i + 1];
							bl += d[i + 2];
							n++;
						}
					}
				}
				var hx = function (c) {
					return ('0' + Math.round(c / n).toString(16)).slice(-2);
				};
				Bg.setKey({ c: '#' + hx(r) + hx(g) + hx(bl) });
				keyOn();
				drawDlg();
				toast('Farba plátna nastavená podľa okrajov obrazu.');
			};
			var slider = function (k, label, v) {
				return '<label class="myc-bgsl">' + label + '<input type="range" min="0" max="100" value="' + v + '" data-bgk="' + k + '"><i>' + v + '</i></label>';
			};
			var drawDlg = function () {
				if (!dlg) {
					return;
				}
				var m = Bg.mode(), k = Bg.key();
				var tabs = [['bg', 'Pozadie'], ['key', 'Chroma key'], ['cam', 'Kamera']].map(function (x) {
					return '<button type="button" role="tab" class="' + (x[0] === tab ? 'on' : '') + '" data-bgtab="' + x[0] + '">' + x[1] + '</button>';
				}).join('');
				var body = '';
				if (tab === 'bg') {
					body = '<div class="myc-bgms">' + modes(m) + '</div><span>Obrázky</span><div class="myc-bgts grid">' + thumbs(BGS.map(function (b) {
						return 'p:' + b[0];
					}), Bg.img()) + '</div><span>Moje obrázky</span><div class="myc-bgts grid">' + Bg.ups().map(function (u) {
						return '<span class="myc-bgu">' + thumbs([u.id], Bg.img()) + '<button type="button" class="myc-bgx" data-bgdel="' + bgEsc(u.id) + '" title="Odstrániť" aria-label="Odstrániť obrázok">✕</button></span>';
					}).join('') + '<button type="button" class="myc-bgt add" data-bgup="1">+ Nahrať</button></div><input type="file" accept="image/*" hidden>';
				} else if (tab === 'key') {
					body = (m === 'key' ? '<p class="myc-bgok">✓ Plátno je zapnuté – vpravo vidíš, ako ťa uvidia ostatní.</p>' : '<button type="button" class="myc-bgwide red" data-bgmode="key">Zapnúť plátno (chroma key)</button>') + '<p class="myc-bgnote">Plátno (chroma key) potrebuje zelenú alebo modrú stenu či látku za tebou a rovnomerné svetlo. Farba plátna sa nahradí zvoleným obrázkom.</p>' +
						'<div class="myc-bgkc"><span>Farba plátna</span><button type="button" data-bgkc="#16a34a" style="background:#16a34a" class="' + (k.c === '#16a34a' ? 'on' : '') + '" aria-label="Zelená"></button><button type="button" data-bgkc="#1d4ed8" style="background:#1d4ed8" class="' + (k.c === '#1d4ed8' ? 'on' : '') + '" aria-label="Modrá"></button><i style="background:' + bgEsc(k.c) + '" title="Zvolená farba"></i><button type="button" data-bgpick="1" class="txt">Kliknúť do obrazu</button></div>' +
						slider('sim', 'Citlivosť', k.sim) + slider('soft', 'Mäkký okraj', k.soft) + slider('spill', 'Bez odleskov', k.spill) + slider('bri', 'Jas pozadia', k.bri) +
						'<button type="button" class="myc-bgwide" data-bgauto="1">Nastaviť farbu automaticky podľa obrazu</button>';
				} else {
					body = '<label class="myc-bgrow">Kamera<select data-bgcam="1"><option>…</option></select></label><label class="myc-bgrow">Zrkadliť môj náhľad<input type="checkbox" data-bgmir="1"' + (store.get('camMirror') === '0' ? '' : ' checked') + '></label><label class="myc-bgrow">Sila rozmazania<select data-bgbr="1"><option value="strong">Silné</option><option value="soft"' + (store.get('callBlurR') === 'soft' ? ' selected' : '') + '>Jemné</option></select></label>' + camAdj.html(camVid());
				}
				dlg.querySelector('.myc-bgtabs').innerHTML = tabs;
				dlg.querySelector('.myc-bgbody').innerHTML = body;
				var fi = dlg.querySelector('input[type=file]');
				if (fi) {
					fi.addEventListener('change', function () {
						bgUpload(fi.files[0]).then(function (id) {
							bgSet(Bg.mode() === 'key' ? 'key' : 'img', id);
							drawDlg();
						}, function (er) {
							toast(er.message);
						});
					});
				}
				var cs = dlg.querySelector('[data-bgcam]');
				if (cs && navigator.mediaDevices) {
					navigator.mediaDevices.enumerateDevices().then(function (ds) {
						var cur = C2.room ? C2.room.getActiveDevice('videoinput') : '';
						cs.innerHTML = ds.filter(function (d) {
							return d.kind === 'videoinput';
						}).map(function (d, i) {
							return '<option value="' + bgEsc(d.deviceId) + '"' + (d.deviceId === cur ? ' selected' : '') + '>' + bgEsc(d.label || 'Kamera ' + (i + 1)) + '</option>';
						}).join('') || '<option>Žiadna kamera</option>';
					});
				}
				sync();
			};
			var sync = function () {
				if (pv && pv.refresh && !sync.busy) {
					sync.busy = 1;
					try {
						pv.refresh();
					} finally {
						sync.busy = 0;
					}
				}
				if (pop) {
					pop.querySelectorAll('[data-bgmode]').forEach(function (b) {
						b.classList.toggle('on', b.dataset.bgmode === Bg.mode());
					});
				}
				if (dlg) {
					dlg.querySelectorAll('.myc-bgms [data-bgmode]').forEach(function (b) {
						b.classList.toggle('on', b.dataset.bgmode === Bg.mode());
					});
					dlg.querySelectorAll('[data-bgimg]').forEach(function (b) {
						b.classList.toggle('on', b.dataset.bgimg === Bg.img());
					});
					setVid(dlg.querySelector('video.raw'), camVid());
					setTimeout(function () {
						setVid(dlg && dlg.querySelector('video.out'), outVid());
					}, 400);
				}
			};
			var openDlg = function () {
				closeDlg();
				dlg = el('div', 'myc-bgdlg');
				dlg.innerHTML = '<div class="myc-bgbox" role="dialog" aria-label="Nastavenie kamery"><div class="myc-bghd"><b>Nastavenie kamery</b><button type="button" data-bgclose="1" aria-label="Zavrieť">✕</button></div><div class="myc-bgtabs" role="tablist"></div>' +
					'<div class="myc-bgpv"><figure><video class="raw" muted playsinline autoplay></video><figcaption>Kamera teraz</figcaption></figure><figure><video class="out" muted playsinline autoplay></video><figcaption>Tak ťa uvidia ostatní</figcaption></figure></div>' +
					'<div class="myc-bgbody"></div><p class="myc-bgnote">Spracúva sa len v tomto prehliadači, nikam sa neposiela.' + (camVid() ? '' : ' <b>Zapni kameru, aby si videl náhľad.</b>') + '</p></div>';
				host().appendChild(dlg);
				dlg.addEventListener('click', function (e) {
					if (e.target === dlg) {
						return closeDlg();
					}
					if (dlg.classList.contains('picking') && e.target.matches('video.raw')) {
						var v = e.target, r = v.getBoundingClientRect();
						var cv = document.createElement('canvas');
						cv.width = v.videoWidth;
						cv.height = v.videoHeight;
						cv.getContext('2d').drawImage(v, 0, 0);
						var px = cv.getContext('2d').getImageData(Math.floor((e.clientX - r.left) / r.width * v.videoWidth), Math.floor((e.clientY - r.top) / r.height * v.videoHeight), 1, 1).data;
						Bg.setKey({ c: '#' + [px[0], px[1], px[2]].map(function (c) {
							return ('0' + c.toString(16)).slice(-2);
						}).join('') });
						dlg.classList.remove('picking');
						keyOn();
						drawDlg();
						return;
					}
					onClick(e);
				});
				dlg.addEventListener('input', function (e) {
					var ck = e.target.dataset.camk;
					if (ck) { // 1.0.73: obraz kamery
						var tr = camVid(), o2 = {};
						o2[ck] = +e.target.value;
						camAdj.set(tr, o2);
						camAdj.save(tr, ck, +e.target.value);
						e.target.nextElementSibling.textContent = Math.round(e.target.value * 100) / 100;
						return;
					}
					var k = e.target.dataset.bgk;
					if (k) {
						var o = {};
						o[k] = +e.target.value;
						Bg.setKey(o);
						keyOn();
						e.target.nextElementSibling.textContent = e.target.value;
					}
				});
				dlg.addEventListener('change', function (e) {
					var am = e.target.dataset.camauto;
					if (am) { // 1.0.73: automaticky / ručne
						var tr = camVid(), o3 = {};
						var caps = tr && tr.getCapabilities ? tr.getCapabilities()[am] || [] : [];
						o3[am] = e.target.checked ? (caps.indexOf('continuous') >= 0 ? 'continuous' : 'single-shot') : 'manual';
						camAdj.save(tr, am, e.target.checked ? null : 'manual');
						camAdj.set(tr, o3).then(function () {
							setTimeout(drawDlg, 150);
						});
						return;
					}
					if (e.target.dataset.bgcam && pv && pv.pick) {
						pv.pick(e.target.value); // náhľad pred zapnutím: iná kamera
						return;
					}
					if (e.target.dataset.bgcam && C2.room) {
						C2.room.switchActiveDevice('videoinput', e.target.value).then(function () {
							setTimeout(function () {
								bgApply();
								var t3 = camTrack();
								camAdj.apply(t3 && t3.mediaStreamTrack);
								drawDlg();
							}, 300);
						}).catch(function (er) {
							toast('Kameru sa nepodarilo prepnúť: ' + (er.message || er));
						});
					} else if (e.target.dataset.bgmir) {
						store.set('camMirror', e.target.checked ? '1' : '0');
						var ct = camTrack();
						(C2.box ? C2.box.querySelectorAll('.myc-tile video:not(.myc-pip)') : []).forEach(function (v) {
							var vt = v.srcObject && v.srcObject.getVideoTracks ? v.srcObject.getVideoTracks()[0] : null;
							if (ct && vt && (vt === ct.mediaStreamTrack || (ct.getProcessor && ct.getProcessor() && vt === ct.getProcessor().processedTrack))) {
								v.classList.toggle('mirror', e.target.checked);
							}
						});
					} else if (e.target.dataset.bgbr) {
						store.set('callBlurR', e.target.value);
						if (Bg.mode() === 'blur') {
							bgApply();
						}
					}
				});
				drawDlg();
			};
			var closeDlg = function () {
				if (dlg) {
					dlg.querySelectorAll('video').forEach(function (v) {
						v.srcObject = null;
					});
					dlg.remove();
					dlg = null;
				}
			};
			document.addEventListener('click', function (e) {
				if (pop && !pop.contains(e.target) && !e.target.closest('[data-c="bg"]')) {
					close();
				}
			}, true);
			document.addEventListener('keydown', function (e) {
				if (e.key === 'Escape') {
					close();
					closeDlg();
				}
			});
			// 1.0.70: rýchla voľba pozadia v náhľade kamery (pred zapnutím)
			var mini = function (box, p) {
				var m = Bg.mode();
				box.innerHTML = '<div class="myc-bgms">' + modes(m) + '</div><div class="myc-bgts">' + thumbs(Bg.recent(), m === 'img' || m === 'key' ? Bg.img() : '') + '</div>' +

					'<div class="myc-bglinks"><button type="button" class="myc-bgmore" data-bgmore="1">Viac nastavení (plátno, vlastný obrázok)…</button><button type="button" class="myc-bgmore" data-bgcamset="1">Nastavenia kamery (jas, kontrast…)</button></div>';
				if (!box.dataset.on) {
					box.dataset.on = '1';
					box.addEventListener('click', function (e) {
						var b = e.target.closest('button');
						if (!b) {
							return;
						}
						if (b.dataset.bgmode) {
							store.set('callBg', b.dataset.bgmode);
							store.set('callBlur', b.dataset.bgmode === 'blur' ? '1' : '0');
							if (b.dataset.bgmode === 'key' && !store.get('callKey')) {
								tab = 'key';
								openDlg();
							}
						} else if (b.dataset.bgimg) {
							Bg.use(b.dataset.bgimg);
							if (Bg.mode() !== 'key') {
								store.set('callBg', 'img');
							}
							Chroma.cfg();
						} else if (b.dataset.bgmore) {
							return openDlg();
						} else if (b.dataset.bgcamset) {
							tab = 'cam';
							return openDlg();
						}
						p.refresh();
					});
				}
			};
			return { open: open, close: close, openDlg: openDlg, closeDlg: closeDlg, sync: sync, mini: mini, setPreview: function (x) {
				pv = x;
			} };
		})();
		// --- zvonenie: okno prichádzajúceho hovoru (zvoní najviac 30 s, Odmietnuť ho schová)
		var ringBox = null, ringKey = '', ringT = 0, ringAt = 0;
		var ringNo = {};
		var ringHide = function () {
			clearInterval(ringT);
			ringT = 0;
			if (ringBox) {
				ringBox.remove();
				ringBox = null;
			}
			ringKey = '';
		};
		C2.ring = function (list) {
			var r0 = (list || []).filter(function (x) {
				var k = x.room + ':' + x.t;
				var ppl = S.voice && S.voice[x.room] ? Object.keys(S.voice[x.room]).reduce(function (a, v) {
					return a + (S.voice[x.room][v] || []).length;
				}, 0) : 1;
				return !ringNo[k] && !(C2.room && C2.rid === x.room) && ppl > 0 && roomById(x.room);
			})[0];
			if (!r0) {
				ringHide();
				return;
			}
			var key = r0.room + ':' + r0.t;
			if (key === ringKey) {
				return;
			}
			ringHide();
			ringKey = key;
			ringBox = el('div', 'myc-ring');
			var rr = roomById(r0.room);
			ringBox.appendChild(el('div', 'ic', '📞'));
			var tx = el('div', 'tx');
			tx.appendChild(el('b', '', r0.from + ' volá'));
			tx.appendChild(el('small', '', r0.rn ? (encWanted(rr) ? '🔐 ' : '') + r0.rn : (encWanted(rr) ? '🔐 šifrovaný ' : '') + 'súkromný hovor'));
			ringBox.appendChild(tx);
			var ok = el('button', 'myc-btn ok', '📞 Pripojiť sa');
			var no = el('button', 'myc-btn myc-btn2 no', 'Odmietnuť');
			ok.type = no.type = 'button';
			ok.addEventListener('click', function () {
				ringNo[key] = 1;
				ringHide();
				if (!S.open && typeof setOpen === 'function') {
					setOpen(true);
				}
				goRoom(r0.room);
				setTimeout(function () {
					C2.join(r0.room, r0.v || '');
				}, 300);
			});
			no.addEventListener('click', function () {
				ringNo[key] = 1;
				ringHide();
			});
			ringBox.appendChild(ok);
			ringBox.appendChild(no);
			document.body.appendChild(ringBox);
			ringAt = Date.now();
			var p = myPrefs();
			var snd = function () {
				if (Date.now() - ringAt > 30000) {
					clearInterval(ringT);
					return;
				}
				if (p.sound && p.status !== 'dnd') {
					playSound('bell', 1.2);
				}
			};
			snd();
			ringT = setInterval(snd, 2200);
			notify('📞 ' + r0.from + ' volá', r0.rn ? r0.rn + ' · Chat Hedlajner' : 'Súkromný hovor · Chat Hedlajner');
		};
		var build = function () {
			if (C2.box) {
				return;
			}
			C2.box = el('div', 'myc-call');
			C2.box.style.display = 'none';
			C2.box.innerHTML = '<div class="myc-cbar"><span class="myc-ctitle"></span><button type="button" data-c="code" class="myc-ccode" style="display:none"></button><button type="button" data-c="lay" title="Rozloženie videa">▦</button><button type="button" data-c="undock" title="Oddokovať hovor do samostatného okna (dá sa presunúť aj na iný monitor)">⧉</button><button type="button" data-c="big" title="Väčšie okno hovoru">⤢</button></div><div class="myc-tiles"></div>' +
				'<div class="myc-cctl"><button type="button" data-c="snd" class="myc-csnd" style="display:none">🔈 Zapnúť zvuk</button><button type="button" data-c="smoke" class="myc-csmoke" title="Idem si zapáliť – ostatní uvidia pri tebe 🚬 (AFK); mikrofón ani zvuk sa nevypnú">🚬</button><button type="button" data-c="mic">🎤</button><button type="button" data-c="deaf">🎧</button><button type="button" data-c="cam">📷</button><button type="button" data-c="bg" style="display:none" title="Pozadie kamery – žiadne, rozmazané, obrázok alebo plátno (chroma key)">🖼</button><button type="button" data-c="scr">🖥</button><button type="button" data-c="ring" style="display:none" title="Zazvoniť členom (dostanú okno hovoru a notifikáciu do mobilu)">🔔 Zazvoniť</button><button type="button" data-c="end" class="myc-cend" style="display:none" title="Ukončiť hovor pre všetkých (správca) – všetkých odpojí">⏏ Ukončiť pre všetkých</button><button type="button" data-c="leave" class="myc-cleave" title="Odísť z hovoru">🚪 Odísť</button></div>';
			// 1.0.55: tlačidlá doplnkov v lište hovoru (window.MYC_EXT[].call) – napr. 🖱 Vzdialené ovládanie (My Remote Desktop), pred Odísť
			var cctl = C2.box.querySelector('.myc-cctl');
			extList().forEach(function (x) {
				var ct = null;
				try { ct = x.call && x.call(); } catch (er) { ct = null; }
				if (!ct) {
					return;
				}
				var xb = el('button', 'myc-cext', ct.label || ct.icon || '⋯');
				xb.type = 'button';
				xb.title = ct.title || '';
				xb.addEventListener('click', function (ev) {
					ev.preventDefault();
					ev.stopPropagation();
					ct.click(roomById((C2.room && C2.rid) || S.room) || roomById(S.room), xb);
				});
				cctl.insertBefore(xb, cctl.querySelector('[data-c="ring"]'));
			});
			C2.audio = el('div', 'myc-caudio');
			C2.box.appendChild(C2.audio);
			panel.insertBefore(C2.box, body);
			document.addEventListener('fullscreenchange', function () {
				if (!document.fullscreenElement) {
					render();
				}
			});
			var micB = C2.box.querySelector('[data-c="mic"]');
			micB.addEventListener('pointerdown', function (e) {
				if (pttOn()) {
					e.preventDefault();
					pttSet(true);
				}
			});
			['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
				micB.addEventListener(ev, function () {
					if (pttOn()) {
						pttSet(false);
					}
				});
			});
			C2.box.addEventListener('click', function (e) {
				var b = e.target.closest('[data-c]');
				var rm = C2.room;
				if (!b || !rm) {
					return;
				}
				var lp = rm.localParticipant;
				var c = b.dataset.c;
				var fail = function (er) {
					toast(er && er.name === 'NotAllowedError' ? 'Prehliadač nepovolil prístup (mikrofón, kamera alebo obrazovka). Povoľ ho v nastaveniach stránky.' : 'Nepodarilo sa: ' + (er && er.message ? er.message : er));
					render();
				};
				if (c === 'mic' && pttOn()) {
					return; // stlač a hovor: tlačidlo sa drží (pointerdown / pointerup)
				}
				if (c === 'mic') {
					var on = !lp.isMicrophoneEnabled;
					callSave('call_mic', on);
					callSnd('snd_mute', on ? 'micon' : 'micoff');
					C2.ann.say(on ? 'mic_on' : 'mic_off');
					micOn(lp, on).then(render, fail);
				} else if (c === 'deaf') {
					C2.deaf = !C2.deaf;
					callSave('call_snd', !C2.deaf);
					applyDeaf();
					render();
					toast(C2.deaf ? '🔕 Zvuk hovoru je vypnutý, ostatných nepočuješ.' : '🎧 Zvuk hovoru je zapnutý.');
				} else if (c === 'cam') {
					if (!lp.isCameraEnabled && Dev.on('cam_prev') && Dev.md) {
						camPreview(function (id) {
							lp.setCameraEnabled(true, id ? { deviceId: id } : undefined).then(function () {
								C2.ann.say('cam_on'); // 1.0.51
								render();
							}, fail);
						});
					} else {
						lp.setCameraEnabled(!lp.isCameraEnabled, !lp.isCameraEnabled && Dev.get('cam') ? { deviceId: Dev.get('cam') } : undefined).then(function () {
							C2.ann.say(lp.isCameraEnabled ? 'cam_on' : 'cam_off'); // 1.0.51
							render();
						}, fail);
					}
				} else if (c === 'scr') {
					if (lp.isScreenShareEnabled) {
						lp.setScreenShareEnabled(false).then(function () {
							C2.ann.say('screen_off'); // 1.0.51
							render();
						}, fail);
					} else {
						scrMenu(b, lp, fail);
					}
				} else if (c === 'smoke') {
					// 1.0.61: 🚬 len ukazovateľ (AFK) – mikrofón ani zvuk nemení; ostatní ho vidia cez atribúty LiveKitu
					var sOn = !smokeOn(lp);
					// 1.0.63: počítadlo je pri účte na serveri (každý vlastné, stále rastie); hosť bez počítadla
					(sOn && S.me && !S.me.guest ? api('smoke', { method: 'POST' }).then(function (d) {
						if (d && d.often) {
							// 1.0.64: príliš skoro po predchádzajúcej – nezačne sa ani nezapočíta
							Ann.say('smoke_often');
							toast('🚬 Fajčíš príliš často – ďalšia cigareta o ' + Math.max(1, +d.wait || 0) + ' s.');
							throw { often: true };
						}
						return String((d && d.n) || 'x');
					}, function () {
						return 'x';
					}) : Promise.resolve(sOn ? 'x' : '')).then(function (val) {
						return lp.setAttributes({ smoke: val }).then(function () {
							return val;
						});
					}).then(function (val) {
						Ann.smoke(lp, val); // 1.0.62: počuje aj ten, kto ide fajčiť
						render();
						toast(sOn ? '🚬 Ostatní vidia, že si si išiel zapáliť.' : 'Si späť – 🚬 zmizlo.');
					}, function (er) {
						if (er && er.often) {
							return;
						}
						toast('🚬 sa nepodarilo zapnúť – odíď z hovoru a pripoj sa znova.');
					});
				} else if (c === 'snd') {
					rm.startAudio().then(render);
				} else if (c === 'bg') {
					BgUi.open(b); // 1.0.69: rýchla ponuka pozadia kamery
				} else if (c === 'ring') {
					b.disabled = true;
					api('voice/ring', { method: 'POST', body: { room: C2.rid, v: C2.vk } }).then(function (d) {
						if (d.n) {
							C2.ann.say('ring'); // 1.0.51
						}
						toast(d.n ? '🔔 Zvoní ' + d.n + (d.n === 1 ? ' človeku' : ' ľuďom') + '.' : 'Nie je komu zvoniť (všetci sú v hovore alebo majú kanál stlmený).');
					}, function (er) {
						toast(er.message);
					}).then(function () {
						setTimeout(function () {
							b.disabled = false;
						}, 5000);
					});
				} else if (c === 'lay') {
					var li = LAYS.map(function (x) {
						return x[0];
					}).indexOf(C2.layout);
					C2.layout = LAYS[(li + 1) % LAYS.length][0];
					store.set('callLay', C2.layout);
					C2.focus = '';
					toast(LAYS[(li + 1) % LAYS.length][1] + ' ' + LAYS[(li + 1) % LAYS.length][2]);
					render();
				} else if (c === 'code') {
					toast('🔐 Hovor je šifrovaný: obraz a zvuk vidia len účastníci, server nie. Kód ' + (CK ? CK.code : '') + ' musí mať každý v hovore rovnaký – porovnajte si ho (povedzte ho nahlas).');
				} else if (c === 'big') {
					C2.box.classList.toggle('big');
				} else if (c === 'undock') {
					undock();
				} else if (c === 'leave') {
					C2.leave();
				} else if (c === 'end') {
					// 0.92.0: správca ukončí hovor všetkým (pri LIVE ho zároveň vypne)
					var er = roomById(C2.rid);
					if (!er) {
						return;
					}
					var eb = C2.box.querySelector('[data-c="end"]');
					if (eb.dataset.sure !== '1') {
						eb.dataset.sure = '1';
						eb.textContent = '⏏ Naozaj? Klikni znova';
						setTimeout(function () {
							eb.dataset.sure = '';
							eb.textContent = '⏏ Ukončiť pre všetkých';
						}, 4000);
						return;
					}
					eb.dataset.sure = '';
					api('rooms/' + er.id + '/close', { method: 'POST', body: {} }).then(function (d) {
						toast(d.live ? 'LIVE je ukončené a všetci sú odpojení.' : 'Hovor je ukončený pre všetkých.');
					}, function (e2) {
						toast(e2.message);
					});
				}
			});
		};
		C2.leave = function () {
			if (pipWin) {
				pipWin.close();
			}
			// 1.0.50: po odchode zmiznem zo zoznamu „v hovore“ hneď (server to uvidí o pár sekúnd neskôr)
			if (C2.rid && S.me) {
				S.voiceLeft = { rid: C2.rid, vk: C2.vk, t: Date.now() };
				voiceLeftApply();
			}
			var rm = C2.room;
			C2.room = null;
			C2.rid = 0;
			C2.vk = '';
			ckStop();
			renderRooms();
			if (rm) {
				rm.disconnect();
			}
			gainStop();
			if (C2.audio) {
				C2.audio.innerHTML = '';
			}
			render();
			C2.sync();
		};
		C2.join = function (rid, vk) {
			S.voiceLeft = null; // 1.0.50
			var r = roomById(rid);
			if (!r || C2.busy) {
				return;
			}
			vk = vk || (r.voices && r.voices[0] ? r.voices[0].k : 'v1');
			C2.deaf = !callPref('call_snd');
			if (C2.room) {
				C2.leave();
			}
			C2.busy = true;
			C2.sync();
			var tok;
			api('voice/token', { method: 'POST', body: { room: rid, v: vk } }).then(function (d) {
				tok = d;
				return loadLk();
			}).then(function (LK) {
				if (encWanted(r) && !(LK.isE2EESupported() && E2E.ok && window.Worker && C.lkE2ee)) {
					throw new Error('Tento prehliadač nevie šifrovaný hovor (potrebuje aktuálny Chrome, Edge, Firefox alebo Safari).');
				}
				return encWanted(r) ? E2E.publish().then(function () {
					return LK;
				}) : LK;
			}).then(function (LK) {
				build();
				// kvalita hovoru podľa miestnosti alebo kanála: low šetrí dáta, normal ako doteraz, high = originál
				var cq = (roomById(rid) || {}).callq || 'normal';
				// 1.0.14: podmiestnosť môže mať vlastnú kvalitu
				((roomById(rid) || {}).voices || []).forEach(function (vv) {
					if (vv.k === vk && vv.q) {
						cq = vv.q;
					}
				});
				if (Saver.on()) {
					cq = 'low'; // úspora dát: hovor v nízkej kvalite
				}
				var ropt = { adaptiveStream: true, dynacast: true, videoCaptureDefaults: { resolution: LK.VideoPresets.h540.resolution } };
				if (cq === 'low') {
					ropt.videoCaptureDefaults = { resolution: LK.VideoPresets.h360.resolution };
					ropt.publishDefaults = { audioPreset: LK.AudioPresets.telephone, dtx: true, red: false, simulcast: false, videoEncoding: { maxBitrate: 350000, maxFramerate: 15 } };
				} else if (cq === 'high') {
					ropt.videoCaptureDefaults = { resolution: LK.VideoPresets.h1080.resolution };
					ropt.publishDefaults = { audioPreset: LK.AudioPresets.musicHighQuality, dtx: false, red: true, videoEncoding: { maxBitrate: 4500000, maxFramerate: 30 } };
				}
				ropt.audioCaptureDefaults = Dev.audio();
				if (Dev.get('cam')) {
					ropt.videoCaptureDefaults.deviceId = Dev.get('cam');
				}
				if (Dev.get('spk') && Dev.sinkOk) {
					ropt.audioOutput = { deviceId: Dev.get('spk') };
				}
				var kp = null;
				if (encWanted(r)) {
					// šifrovanie obrazu a zvuku v prehliadači (dátový kanál nie: kľúč hovoru je šifrovaný zvlášť)
					kp = new LK.ExternalE2EEKeyProvider();
					ropt.e2ee = { keyProvider: kp, worker: new Worker(C.lkE2ee) };
				}
				var rm = new LK.Room(ropt);
				var E = LK.RoomEvent;
				rm.on(E.DataReceived, ckData);
				if (E.EncryptionError) {
					rm.on(E.EncryptionError, function () {
						if (!C2.encErr) {
							C2.encErr = 1;
							toast('🔐 Šifrovanie hovoru hlási chybu – ak niekoho nepočuješ, nech sa odpojí a pripojí znova.');
						}
					});
				}
				rm.on(E.LocalTrackPublished, function (pub) {
					if (pub && pub.source === LK.Track.Source.Camera && Bg.mode() !== 'none') {
						bgApply().catch(function () {});
					} else if (pub && (pub.source === LK.Track.Source.Camera || pub.source === LK.Track.Source.ScreenShare)) {
						camPerf();
					}
					if (pub && pub.source === LK.Track.Source.Camera && pub.track) {
						setTimeout(function () {
							camAdj.apply(pub.track.mediaStreamTrack); // 1.0.73: uložený jas, kontrast…
						}, 600);
					}
				});
				rm.on(E.LocalTrackUnpublished, function (pub) {
					if (pub && pub.source === LK.Track.Source.ScreenShare) {
						camPerf(); // 1.0.72: po skončení zdieľania kamera späť na bežnú kvalitu
					}
				});
				[E.ParticipantConnected, E.ParticipantDisconnected, E.TrackSubscribed, E.TrackUnsubscribed, E.TrackMuted, E.TrackUnmuted, E.LocalTrackPublished, E.LocalTrackUnpublished, E.AudioPlaybackStatusChanged, E.ParticipantMetadataChanged].forEach(function (ev) {
					rm.on(ev, render);
				});
				rm.on(E.ParticipantConnected, function (p) {
					callSnd('snd_join', 'join');
					C2.ann.person(p, 'join');
				});
				rm.on(E.ParticipantDisconnected, function (p) {
					callSnd('snd_join', 'leave');
					C2.ann.person(p, 'leave');
					if (rm.remoteParticipants && !rm.remoteParticipants.size) {
						C2.ann.say('alone_left'); // 1.0.51
					}
				});
				// 1.0.51: niekto iný začal zdieľať obrazovku
				rm.on(E.TrackPublished, function (pub, p) {
					if (pub && pub.source === LK.Track.Source.ScreenShare) {
						C2.ann.person(p, 'share');
					}
				});
				if (E.Reconnecting) {
					rm.on(E.Reconnecting, function () {
						C2.ann.say('lost');
					});
					rm.on(E.Reconnected, function () {
						C2.ann.say('back');
					});
				}
				rm.on(E.TrackSubscribed, function (track) {
					if (track.kind === 'audio') {
						var ae = track.attach();
						ae.muted = C2.deaf;
						Dev.sink(ae);
						C2.audio.appendChild(ae);
						var who = arguments[2];
						var tv = who ? (track.source === window.LivekitClient.Track.Source.ScreenShareAudio ? scrVolOf(who.identity) : volOf(who.identity)) : 100;
						if (who && (tv !== 100 || Dev.vol('volOut') !== 100)) {
							try {
								track.setVolume(tv / 100 * Dev.vol('volOut') / 100);
							} catch (e) {}
						}
					}
				});
				rm.on(E.TrackUnsubscribed, function (track) {
					track.detach().forEach(function (x) {
						x.remove();
					});
				});
				if (E.ParticipantAttributesChanged) {
					rm.on(E.ParticipantAttributesChanged, function (ch, p) {
						render(); // 1.0.61: 🚬 zapol / vypol
						if (ch && 'smoke' in ch && p && p !== rm.localParticipant) {
							Ann.smoke(p, ch.smoke || ''); // 1.0.62: hlásenie pre ostatných
						}
					});
				}
				rm.on(E.ActiveSpeakersChanged, function (sp) {
					var ids = sp.map(function (p) {
						return p.sid;
					});
					var rs = sp.filter(function (p) {
						return p !== rm.localParticipant;
					})[0];
					if (rs && rs.sid !== C2.lastSpk && C2.layout === 'speaker' && !C2.focus) {
						// hovoriaci veľký: prepne sa s malým oneskorením (nie pri každom slove)
						C2.lastSpk = rs.sid;
						clearTimeout(spkT);
						spkT = setTimeout(render, 600);
					}
					C2.box.querySelectorAll('.myc-tile').forEach(function (t) {
						t.classList.toggle('speak', ids.indexOf(t.dataset.sid) >= 0);
					});
				});
				rm.on(E.Disconnected, function (why) {
					if (C2.room === rm) {
						var DR = LK.DisconnectReason || {};
						C2.room = null;
						C2.rid = 0;
						C2.vk = '';
						ckStop();
						if (C2.audio) {
							C2.audio.innerHTML = '';
						}
						render();
						C2.sync();
						C2.ann.say(why === DR.CLIENT_INITIATED || why === DR.ROOM_DELETED || why === DR.PARTICIPANT_REMOVED ? 'end' : 'lost');
						toast(why !== undefined && why === DR.PARTICIPANT_REMOVED ? '🚫 Správca ťa vyhodil z hovoru.' : why !== undefined && why === DR.ROOM_DELETED ? 'Správca ukončil hovor pre všetkých.' : 'Hovor skončil (spojenie sa prerušilo).');
					}
				});
				C2.room = rm;
				C2.rid = rid;
				C2.vk = tok.v || vk;
				C2.name = r.name + ' · ' + (tok.name || 'Hlas');
				C2.encErr = 0;
				return rm.connect(tok.url, tok.token).then(function () {
					return kp ? ckStart(rm, kp, rid, C2.vk) : null;
				}).then(function () {
					rm.startAudio();
					// 1.0.51: „Vitaj, Meno.“ (hosť „Vitaj.“) a keď nikto nie je, „Si tu zatiaľ sám.“
					C2.ann.welcome(!(rm.remoteParticipants && rm.remoteParticipants.size));
					if (pttOn()) {
						toast('Stlač a hovor: drž ' + Dev.keyName(Dev.pttKey()) + ' alebo tlačidlo 🎙 Drž a hovor.');
						return micOn(rm.localParticipant, true).then(function () {
							C2.ptt = false;
							return rm.localParticipant.setMicrophoneEnabled(false);
						}).catch(function (er) {
							toast(er && er.name === 'NotAllowedError' ? 'Si v hovore bez mikrofónu (prehliadač ho nepovolil). Počúvať môžeš.' : 'Mikrofón sa nezapol: ' + (er && er.message ? er.message : er));
						});
					}
					if (!callPref('call_mic')) {
						toast('Si v hovore s vypnutým mikrofónom (zapneš ho tlačidlom 🎙️ Mikrofón).');
						return null;
					}
					return micOn(rm.localParticipant, true).catch(function (er) {
						toast(er && er.name === 'NotAllowedError' ? 'Si v hovore bez mikrofónu (prehliadač ho nepovolil). Počúvať môžeš.' : 'Mikrofón sa nezapol: ' + (er && er.message ? er.message : er));
					});
				});
			}).then(function () {
				C2.busy = false;
				render();
				C2.sync();
				renderRooms();
			}, function (er) {
				C2.busy = false;
				ckStop();
				if (C2.room) {
					C2.room.disconnect();
				}
				C2.room = null;
				C2.rid = 0;
				render();
				C2.sync();
				toast(er && er.message ? er.message : 'Do hovoru sa nepodarilo pripojiť.');
			});
		};
		window.addEventListener('pagehide', function () {
			if (C2.room) {
				C2.room.disconnect();
			}
		});
		// 0.99.0: citlivosť mikrofónu (aktivácia hlasom) – pod nastavenou úrovňou sa posiela ticho; meria sa na kópii stopy
		C2.vad = { lvl: 0, open: true, mst: null, ac: null };
		var vadStop = function () {
			var v = C2.vad;
			if (v.ac) {
				try {
					v.ac.close();
				} catch (e) {}
			}
			if (v.cl) {
				try {
					v.cl.stop();
				} catch (e) {}
			}
			if (v.mst && v.mst.readyState === 'live' && !v.muted()) {
				v.mst.enabled = true;
			}
			v.ac = v.cl = v.mst = null;
			v.lvl = 0;
			v.open = true;
		};
		C2.vad.muted = function () {
			var LK = window.LivekitClient;
			var pub = C2.room && LK && C2.room.localParticipant.getTrackPublication(LK.Track.Source.Microphone);
			return !pub || pub.isMuted || !pub.track || pub.track.isMuted;
		};
		var vadAttach = function (mst) {
			vadStop();
			var AC = window.AudioContext || window.webkitAudioContext;
			if (!AC) {
				return;
			}
			var v = C2.vad;
			v.mst = mst;
			v.cl = mst.clone(); // kópia sa nevypína, aby sme počuli, kedy začneš hovoriť
			v.cl.enabled = true;
			v.ac = new AC();
			var src = v.ac.createMediaStreamSource(new MediaStream([v.cl]));
			var sp = v.ac.createScriptProcessor(1024, 1, 1); // beží v zvukovom vlákne, aj keď je okno v pozadí
			var mute = v.ac.createGain();
			mute.gain.value = 0;
			src.connect(sp);
			sp.connect(mute);
			mute.connect(v.ac.destination);
			var last = 0;
			var above = 0;
			sp.onaudioprocess = function (e) {
				var pc = Dev.dbPc(e.inputBuffer.getChannelData(0));
				v.lvl = pc;
				var th = Dev.vad();
				var now = Date.now();
				above = pc >= th ? above + 1 : 0;
				if (!th || pttOn()) {
					v.open = true;
				} else if (above >= 2 || (v.open && pc >= th)) {
					// otvorí až zvuk dlhší ako ~40 ms (reč), krátke ťuknutie klávesnice nie
					v.open = true;
					last = now;
				} else if (now - last > 700) {
					v.open = false; // 0,7 s ticha pod hranicou: zavrieť
				}
				if (v.mst && v.mst.readyState === 'live' && !v.muted() && v.mst.enabled !== v.open) {
					v.mst.enabled = v.open;
				}
			};
			if (v.ac.state === 'suspended') {
				v.ac.resume().catch(function () {});
			}
		};
		setInterval(function () {
			var LK = window.LivekitClient;
			var pub = C2.room && LK && C2.room.localParticipant.getTrackPublication(LK.Track.Source.Microphone);
			var mst = pub && pub.track && pub.track.mediaStreamTrack;
			if (!mst || mst.readyState !== 'live') {
				if (C2.vad.mst) {
					vadStop();
				}
				return;
			}
			if (!Dev.vad() && !(C2.vadWant > Date.now())) {
				if (C2.vad.mst) {
					vadStop(); // vypnuté: mikrofón vysiela stále
				}
				return;
			}
			if (C2.vad.mst !== mst) {
				vadAttach(mst);
			}
		}, 600);
		// 0.99.9: hlasové hlásenia v hovore (nahrávky z My Chat → Hlásenia v hovoroch); vo vysielačke nie
		var Ann = { d: null, q: [], busy: false, names: {}, gate: Promise.resolve() };
		Ann.load = function () {
			if (Ann.d) {
				return Promise.resolve(Ann.d);
			}
			return api('ann').then(function (d) {
				Ann.d = d || { urls: {} };
				return Ann.d;
			}, function () {
				Ann.d = { on: false, urls: {} };
				return Ann.d;
			});
		};
		Ann.ok = function () {
			return store.get('annOff') !== '1' && !C2.deaf;
		};
		Ann.next = function () {
			if (Ann.busy || !Ann.q.length) {
				return;
			}
			Ann.busy = true;
			var a = new Audio(Ann.q.shift());
			a.volume = Math.max(0, Math.min(1, Dev.vol('annVol') / 100 * Math.min(100, Dev.vol('volOut')) / 100));
			try {
				Dev.sink(a);
			} catch (e) {}
			var done = function () {
				Ann.busy = false;
				Ann.next();
			};
			a.onended = done;
			a.onerror = done;
			a.play().catch(done);
		};
		Ann.play = function (u) {
			if (!u || !Ann.ok()) {
				return;
			}
			Ann.q.push(u);
			if (Ann.q.length > 3) {
				Ann.q.shift(); // pri návale ľudí sa nehromadí
			}
			Ann.next();
		};
		Ann.say = function (id) {
			Ann.gate.then(Ann.load).then(function (d) {
				if (d.on && d.urls) {
					Ann.play(d.urls[id]);
				}
			});
		};
		Ann.person = function (p, k) {
			return Ann.gate.then(Ann.load).then(function (d) {
				if (!d.on) {
					return;
				}
				var m = /^u(\d+)$/.exec((p && p.identity) || '');
				if (!d.names || !m || !S.me || S.me.guest) {
					Ann.play(d.urls[k]);
					return;
				}
				if (!Ann.names[m[1]]) {
					Ann.names[m[1]] = api('ann/name/' + m[1]).catch(function () {
						return {};
					});
				}
				return Ann.names[m[1]].then(function (x) {
					Ann.play((x && x[k]) || d.urls[k]);
				});
			});
		};
		// 1.0.62: 🚬 – „{meno} si išiel zapáliť. Už tretíkrát.“ / „{meno} sa spokojne vrátil z cigarety.“ (počujú všetci v hovore)
		Ann.smoke = function (p, val) {
			if (!val || val === '0') {
				Ann.person(p, 'smoke_back');
				return;
			}
			var n = parseInt(val, 10);
			// 1.0.63: „Cigareta číslo N.“ – nahrávka čísla sa vygeneruje raz pre všetkých
			var cnt = n > 0 && S.me && !S.me.guest ? api('ann/count/' + n).catch(function () {
				return {};
			}) : Promise.resolve({});
			Ann.person(p, 'smoke').then(function () {
				return cnt;
			}).then(function (x) {
				if (x && x.url) {
					Ann.play(x.url);
				}
			});
		};
		// 1.0.52: privítanie vždy prvé – ostatné hlásenia počkajú, kým sa zaradí (meno sa môže chvíľu načítavať)
		Ann.welcome = function (alone) {
			var me = S.me && !S.me.guest ? S.me.id : 0;
			Ann.gate = Ann.load().then(function (d) {
				if (!d.on) {
					return;
				}
				var nm = me && d.names ? (Ann.names[me] || (Ann.names[me] = api('ann/name/' + me).catch(function () {
					return {};
				}))) : Promise.resolve({});
				return Promise.race([nm, new Promise(function (res) {
					setTimeout(function () {
						res({});
					}, 5000);
				})]).then(function (x) {
					Ann.play((x && x.welcome) || d.urls.welcome);
					if (alone) {
						Ann.play(d.urls.alone);
					}
				});
			}).catch(function () {});
		};
		C2.ann = Ann;
		// 0.99.13: kým je v hovore video, panely bez rozmazania pozadia (rozmazanie nad pohyblivým videom zaťaží procesor a grafiku)
		setInterval(function () {
			var v = !!(C2.room && C2.box && C2.box.querySelector('video'));
			document.documentElement.classList.toggle('myc-vidon', v);
		}, 1000);
		C2.loadLk = loadLk;
		return C2;
	}());
	// aplikácia (PWA) na chat.hedlajner.sk: service worker, inštalácia, notifikácie Web Push
	var PWA = (function () {
		var P = { prompt: null, reg: null };
		var host = APP && 'serviceWorker' in navigator && location.protocol === 'https:' && /^chat\./.test(location.hostname);
		P.ok = function () {
			return !!(host && window.PushManager && window.Notification);
		};
		if (host) {
			navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(function (r) {
				P.reg = r;
			}).catch(function () {});
			navigator.serviceWorker.addEventListener('message', function (e) {
				if (e.data && e.data.myc === 'open') {
					openFromUrl(e.data.url);
				}
			});
		}
		window.addEventListener('beforeinstallprompt', function (e) {
			e.preventDefault();
			P.prompt = e;
		});
		P.install = function () {
			if (P.prompt) {
				P.prompt.prompt();
				P.prompt.userChoice.then(function (c) {
					P.prompt = null;
					toast(c.outcome === 'accepted' ? '✅ Aplikácia Hedlajner Chat sa inštaluje.' : 'Inštalácia zrušená.');
				});
			} else {
				toast(/iPhone|iPad/.test(navigator.userAgent) ? 'Na iPhone: v Safari klikni Zdieľať a potom Pridať na plochu.' : 'Prehliadač inštaláciu teraz neponúka: v Chrome alebo Edge otvor ponuku ⋮ a zvoľ Nainštalovať Hedlajner Chat (alebo Aplikácie → Inštalovať).');
			}
		};
		var key = function () {
			var b = (C.vapid + '='.repeat((4 - C.vapid.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
			var raw = atob(b), out = new Uint8Array(raw.length);
			for (var i = 0; i < raw.length; i++) {
				out[i] = raw.charCodeAt(i);
			}
			return out;
		};
		P.sub = function () {
			if (!P.ok()) {
				return Promise.resolve(null);
			}
			return navigator.serviceWorker.ready.then(function (r) {
				return r.pushManager.getSubscription();
			}).catch(function () {
				return null;
			});
		};
		P.on = function () {
			store.set('pushOff', '');
			return Notification.requestPermission().then(function (perm) {
				if (perm !== 'granted') {
					throw new Error('Prehliadač notifikácie nepovolil. Povoľ ich v nastaveniach stránky (zámok vedľa adresy).');
				}
				return navigator.serviceWorker.ready;
			}).then(function (r) {
				return r.pushManager.getSubscription().then(function (s) {
					return s || r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key() });
				});
			}).then(function (s) {
				var j = s.toJSON();
				return api('push/sub', { method: 'POST', body: { endpoint: j.endpoint, keys: j.keys, test: 1 } });
			}).then(function () {
				return '🔔 Notifikácie sú zapnuté. Skúšobná notifikácia príde o chvíľu.';
			});
		};
		// 1.0.23: odber tohto zariadenia pri každom spustení obnoviť na serveri; ak má povolenie, ale odber chýba
		// (napr. upozornenia zapnuté na počítači, v telefóne nikdy nevznikol odber), vytvoriť ho potichu
		P.sync = function () {
			if (!P.ok() || !C.user || Notification.permission !== 'granted') {
				return Promise.resolve(false);
			}
			return navigator.serviceWorker.ready.then(function (r) {
				return r.pushManager.getSubscription().then(function (s) {
					if (s) {
						return s;
					}
					// 1.0.24: predvolene zapnuté – odber vznikne sám, kým ho na tomto zariadení niekto nevypol
					return store.get('pushOff') ? null : r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key() });
				});
			}).then(function (s) {
				if (!s) {
					return false;
				}
				var j = s.toJSON();
				return api('push/sub', { method: 'POST', body: { endpoint: j.endpoint, keys: j.keys } }).then(function () {
					P.here = true;
					return true;
				});
			}).catch(function () {
				return false;
			});
		};
		P.off = function () {
			return P.sub().then(function (s) {
				if (!s) {
					return '';
				}
				var ep = s.endpoint;
				store.set('pushOff', '1'); // 1.0.24: vypnuté ručne – nezapínať znova samo
				return s.unsubscribe().then(function () {
					return api('push/unsub', { method: 'POST', body: { endpoint: ep } });
				}).then(function () {
					return '🔕 Notifikácie v tomto zariadení sú vypnuté.';
				});
			});
		};
		return P;
	}());
	// otvorenie miestnosti z adresy (?room=ID, &call=1), napr. po kliknutí na notifikáciu
	var openFromUrl = function (u) {
		try {
			var q = new URL(u, location.href).searchParams;
			var id = +q.get('room');
			if (id && roomById(id)) {
				openRoom(id);
				if (+q.get('thread')) {
					setTimeout(function () {
						openThread(+q.get('thread'));
					}, 300);
				}
				if (q.get('call') === '1' && Call && !Call.room) {
					setTimeout(function () {
						Call.join(id, '');
					}, 400);
				}
				return true;
			}
		} catch (e) {}
		return false;
	};
	S.startUrl = location.href;
	// 1.0.23: po spustení (a pri návrate do aplikácie, najviac raz za hodinu) skontroluj odber upozornení tohto zariadenia
	var pwaSyncT = 0;
	var pwaSync = function () {
		if (!S.me || S.me.guest || Date.now() - pwaSyncT < 3600000) {
			return;
		}
		pwaSyncT = Date.now();
		PWA.sync();
	};
	setTimeout(pwaSync, 6000);
	// 1.0.24: upozornenia predvolene zapnuté – ak prehliadač ešte nepovolil, spýta sa pri prvom ťuknutí v aplikácii (raz)
	var pushAsk = function () {
		document.removeEventListener('pointerdown', pushAsk, true);
		if (!S.me || S.me.guest || !C.vapid || !PWA.ok() || Notification.permission !== 'default' || store.get('pushOff') || store.get('pushAsked')) {
			return;
		}
		store.set('pushAsked', '1');
		Notification.requestPermission().then(function (p) {
			if (p === 'granted') {
				pwaSyncT = 0;
				pwaSync();
			}
		});
	};
	document.addEventListener('pointerdown', pushAsk, true);
	document.addEventListener('visibilitychange', function () {
		if (!document.hidden) {
			pwaSync();
		}
	});
	// vysielačka: 10 kanálov (1–4 aj hostia), na kanál najviac 10 ľudí, len hlas v nízkej kvalite a len kým držíš PTT; používa sa samostatne
	var WT = (function () {
		var W = { room: null, ch: Math.min(+(store.get('wtCh') || 1), C.user ? 10 : 4) || 1, on: false, tx: false, rx: '', busy: false, box: null };
		var CH = 10, GUEST = 4, MAX = 10;
		var gk = store.get('wtGk');
		if (!gk) {
			gk = Math.random().toString(16).slice(2, 12);
			store.set('wtGk', gk);
		}
		var guest = function () {
			return !S.me || S.me.guest;
		};
		var q = function (sel) {
			return W.box ? W.box.querySelector(sel) : null;
		};
		var people = function () {
			return W.room ? W.room.remoteParticipants.size + 1 : +((S.voice && S.voice.wt && S.voice.wt[W.ch]) || 0);
		};
		var lcd = function () {
			ind();
			if (!W.box) {
				return;
			}
			q('.ch').textContent = 'CH ' + (W.ch < 10 ? '0' : '') + W.ch;
			q('.st').textContent = W.busy ? 'LADÍM…' : !W.on ? 'VYPNUTÁ' : W.tx ? '🎙 VYSIELAM' : W.rx ? '📢 ' + W.rx : 'TICHO · PRÍJEM';
			q('.ppl').textContent = '👥 ' + people() + '/' + MAX;
			W.box.classList.toggle('on', W.on);
			W.box.classList.toggle('tx', W.tx);
			W.box.classList.toggle('rx', !!W.rx && !W.tx);
			W.box.querySelectorAll('.wt-key').forEach(function (k) {
				k.classList.toggle('sel', +k.dataset.ch === W.ch);
			});
		};
		var audio = el('div', 'myc-caudio'); // mimo okna vysielačky: hrá aj keď je otvorená iná miestnosť
		document.body.appendChild(audio);
		// indikátor v hornej lište
		var ind = function () {
			var b = root.querySelector('.myc-wtind');
			if (!b) {
				return;
			}
			var show = (W.on || W.busy) && !W.wtOpen;
			b.style.display = show ? '' : 'none';
			b.classList.toggle('rx', !!W.rx);
			b.innerHTML = '<span class="i">📻</span><b>CH ' + W.ch + '</b>' + (W.rx ? '<small></small>' : '');
			if (W.rx) {
				b.querySelector('small').textContent = '📢 ' + W.rx;
			}
			b.title = 'Vysielačka je zapnutá (kanál ' + W.ch + ')' + (W.rx ? ', vysiela ' + W.rx : '') + '. Klik otvorí vysielačku.';
		};
		W.stop = function () {
			var rm = W.room;
			W.room = null;
			W.on = false;
			W.tx = false;
			W.rx = '';
			if (rm) {
				rm.disconnect();
			}
			if (audio) {
				audio.innerHTML = '';
			}
			lcd();
		};
		W.start = function () {
			if (W.busy) {
				return;
			}
			if (guest() && W.ch > GUEST) {
				toast('Kanály 5 až 10 sú len pre prihlásených. Hostia môžu vysielať na kanáloch 1 až 4.');
				return;
			}
			W.busy = true;
			lcd();
			var tok;
			api('wt/token', { method: 'POST', body: { ch: W.ch, gk: gk, nick: S.me && S.me.guest ? S.me.name : '' } }).then(function (d) {
				tok = d;
				return Call.loadLk();
			}).then(function (LK) {
				var rm = new LK.Room({ adaptiveStream: false, dynacast: false, audioCaptureDefaults: Object.assign({ channelCount: 1 }, Dev.audio()), publishDefaults: { audioPreset: { maxBitrate: 12000 }, dtx: true, red: false, forceStereo: false, stopMicTrackOnMute: false } });
				var E = LK.RoomEvent;
				[E.ParticipantConnected, E.ParticipantDisconnected].forEach(function (ev) {
					rm.on(ev, lcd);
				});
				rm.on(E.TrackSubscribed, function (track) {
					if (track.kind === 'audio') {
						var wa = track.attach();
						Dev.sink(wa);
						wa.volume = Math.min(1, Dev.vol('volOut') / 100);
						audio.appendChild(wa);
					}
				});
				rm.on(E.TrackUnsubscribed, function (track) {
					track.detach().forEach(function (x) {
						x.remove();
					});
				});
				rm.on(E.ActiveSpeakersChanged, function (sp) {
					var who = sp.filter(function (x) {
						return x !== rm.localParticipant;
					})[0];
					var n = who ? who.name || '?' : '';
					if (n && !W.rx && !W.tx && myPrefs().sound !== 0) {
						playEvent('rx');
					}
					W.rx = n;
					lcd();
				});
				rm.on(E.Disconnected, function () {
					if (W.room === rm) {
						W.room = null;
						W.on = false;
						W.tx = false;
						W.rx = '';
						lcd();
					}
				});
				W.room = rm;
				return rm.connect(tok.url, tok.token).then(function () {
					rm.startAudio();
				});
			}).then(function () {
				W.busy = false;
				W.on = true;
				store.set('wtCh', String(W.ch));
				lcd();
			}, function (er) {
				W.busy = false;
				if (W.room) {
					W.room.disconnect();
				}
				W.room = null;
				W.on = false;
				lcd();
				toast(er && er.message ? er.message : 'Vysielačka sa nepripojila.');
			});
		};
		W.setCh = function (n) {
			var mx = guest() ? GUEST : CH; // hosť prepína len 1–4
			n = n < 1 ? mx : n > mx ? 1 : n;
			if (guest() && n > GUEST) {
				toast('Kanály 5 až 10 sú len pre prihlásených.');
				return;
			}
			var was = W.on || W.busy;
			if (W.room) {
				W.stop();
			}
			W.ch = n;
			store.set('wtCh', String(n));
			lcd();
			if (was) {
				W.start();
			}
		};
		var down = false;
		W.ptt = function (on) {
			if (on === down) {
				return;
			}
			down = on;
			var rm = W.room;
			if (!rm || !W.on) {
				if (on) {
					toast('Vysielačka je vypnutá, zapni ju tlačidlom ⏻.');
				}
				return;
			}
			W.tx = on;
			lcd();
			if (myPrefs().wt_beep === undefined || +myPrefs().wt_beep) {
				playEvent(on ? 'ptt_on' : 'ptt_off');
			}
			rm.localParticipant.setMicrophoneEnabled(on).catch(function (er) {
				W.tx = false;
				lcd();
				toast(er && er.name === 'NotAllowedError' ? 'Prehliadač nepovolil mikrofón. Povoľ ho v nastaveniach stránky a skús znova.' : 'Mikrofón sa nezapol: ' + (er && er.message ? er.message : er));
			});
		};
		W.open = function () {
			openView('📻 Vysielačka', function (box) {
				box.innerHTML = '';
				box.classList.add('myc-wtbox');
				var keys = '';
				for (var i = 1; i <= CH; i++) {
					keys += '<button type="button" class="wt-key' + (guest() && i > GUEST ? ' lock' : '') + '" data-ch="' + i + '">' + i + (guest() && i > GUEST ? '🔒' : '') + '</button>';
				}
				box.innerHTML = '<div class="myc-wt"><div class="wt-dev">' +
					'<div class="wt-ant"><i></i></div>' +
					'<button type="button" class="wt-side" data-w="ptt" aria-label="PTT (drž a hovor)">PTT</button>' +
					'<div class="wt-body">' +
					'<div class="wt-top"><span class="wt-led" title="Zelená príjem, červená vysielanie"></span><span class="wt-brand">HEDLAJNER · H-10</span><button type="button" class="wt-pow" data-w="pow" title="Zapnúť alebo vypnúť vysielačku">⏻</button></div>' +
					'<div class="wt-grill"></div>' +
					'<div class="wt-lcd"><div class="ch"></div><div class="st"></div><div class="ppl"></div></div>' +
					'<div class="wt-nav"><button type="button" data-w="down" title="Predchádzajúci kanál">▼</button><span>KANÁL</span><button type="button" data-w="up" title="Ďalší kanál">▲</button></div>' +
					'<div class="wt-keys">' + keys + '</div>' +
					'<p class="wt-note"><b>Šetrí prenos:</b> hlas v nízkej kvalite (asi 12 kbit/s, ako telefón), len zvuk a len kým držíš PTT; ticho sa neposiela. Počuješ len ľudí na rovnakom kanáli. Kanály 1–4 aj hostia, 5–10 prihlásení, na kanáli najviac 10 ľudí. Na hovor s videom je 🔊 Hlas v miestnosti.</p>' +
					'<button type="button" class="wt-ptt" data-w="ptt"><b>PTT</b><small>drž a hovor · alebo ' + Dev.keyName(store.get('wtKey') || 'Space').toLowerCase() + '</small></button>' +
					'<div class="wt-mic"></div>' +
					'</div></div></div>';
				W.box = box;
				box.addEventListener('click', function (e) {
					var b = e.target.closest('[data-w], .wt-key');
					if (!b) {
						return;
					}
					if (b.classList.contains('wt-key')) {
						W.setCh(+b.dataset.ch);
					} else if (b.dataset.w === 'pow') {
						W.on || W.busy ? W.stop() : W.start();
					} else if (b.dataset.w === 'up') {
						W.setCh(W.ch + 1);
					} else if (b.dataset.w === 'down') {
						W.setCh(W.ch - 1);
					}
				});
				box.querySelectorAll('[data-w="ptt"]').forEach(function (b) {
					b.addEventListener('pointerdown', function (e) {
						e.preventDefault();
						b.setPointerCapture && b.setPointerCapture(e.pointerId);
						W.ptt(true);
					});
					['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) {
						b.addEventListener(ev, function () {
							W.ptt(false);
						});
					});
					b.addEventListener('contextmenu', function (e) {
						e.preventDefault();
					});
				});
				if (guest() && W.ch > GUEST) {
					W.ch = 1;
				}
				W.wtOpen = true;
				root.classList.add('myc-wtmode');
				['call', 'bell', 'info'].forEach(function (k) {
					var hb = panel.querySelector('[data-a="' + k + '"]');
					if (hb) {
						hb.style.display = 'none';
					}
				});
				lcd();
				if (APP) {
					renderRooms(); // 1.0.60: v bubline by zoznam miestností hneď prekreslil vysielačku (zoznam a obsah sú v jednom okne)
				}
			});
		};
		// odchod z vysielačky: beží ďalej (príjem), ukáže sa v hornej lište; vypína sa tlačidlom ⏻
		W.close = function () {
			root.classList.remove('myc-wtmode');
			if (W.wtOpen) {
				W.ptt(false);
				W.wtOpen = false;
				W.box = null;
				lcd();
			}
		};
		document.addEventListener('keydown', function (e) {
			if (!W.wtOpen || Dev.capture || e.code !== (store.get('wtKey') || 'Space') || e.repeat || /INPUT|TEXTAREA|SELECT/.test((e.target.tagName || ''))) {
				return;
			}
			e.preventDefault();
			W.ptt(true);
		});
		document.addEventListener('keyup', function (e) {
			if (W.wtOpen && e.code === (store.get('wtKey') || 'Space')) {
				W.ptt(false);
			}
		});
		window.addEventListener('blur', function () {
			W.ptt(false);
		});
		W.lcd = lcd;
		return W;
	}());
	// upozornenie prehliadača, keď je karta skrytá (zapína sa v nastaveniach)
	var notifyOn = function () {
		var p = myPrefs();
		return !!(p.notify && p.status !== 'dnd' && window.Notification && Notification.permission === 'granted');
	};
	var notify = function (title, text, always) {
		if (!notifyOn() || (!document.hidden && !always) || quietNow() || myPrefs().status === 'dnd') {
			return;
		}
		try {
			var n = new Notification(title, { body: fmtStrip(text).slice(0, 140), tag: 'myc', icon: C.icon || undefined });
			n.onclick = function () {
				window.focus();
				n.close();
			};
		} catch (e) {}
	};
	// šifrovaná komunikácia (end-to-end): kľúč tohto prehliadača v IndexedDB (súkromná časť sa nedá vybrať),
	// správa sa šifruje AES-GCM a jej kľúč sa zabalí pre každé zariadenie člena (ECDH P-256 + HKDF + AES-KW)
	var sendQ = Promise.resolve(); // odosielané správy idú na server v poradí
	var E2E = (function () {
		var subtle = window.crypto && window.crypto.subtle;
		var ok = !!(subtle && window.indexedDB && window.isSecureContext);
		var b64 = function (buf) {
			var s2 = '', a = new Uint8Array(buf);
			for (var i = 0; i < a.length; i++) {
				s2 += String.fromCharCode(a[i]);
			}
			return btoa(s2);
		};
		var unb64 = function (t) {
			var s2 = atob(t), a = new Uint8Array(s2.length);
			for (var i = 0; i < s2.length; i++) {
				a[i] = s2.charCodeAt(i);
			}
			return a;
		};
		var enc = new TextEncoder(), dec = new TextDecoder();
		var db = function () {
			return new Promise(function (res, rej) {
				var r = indexedDB.open('my-chat-e2e', 1);
				r.onupgradeneeded = function () {
					r.result.createObjectStore('keys');
				};
				r.onsuccess = function () {
					res(r.result);
				};
				r.onerror = function () {
					rej(r.error);
				};
			});
		};
		var idb = function (mode, fn) {
			return db().then(function (d) {
				return new Promise(function (res, rej) {
					var tx = d.transaction('keys', mode);
					var q = fn(tx.objectStore('keys'));
					tx.oncomplete = function () {
						res(q && q.result);
					};
					tx.onerror = function () {
						rej(tx.error);
					};
				});
			});
		};
		var mine = null;
		var keyFor = function (uid) {
			return 'u' + uid;
		};
		// vlastný kľúč (vytvorí sa raz na prehliadač a používateľa); verejná časť sa pošle na server
		var ensure = function () {
			if (!ok || !C.user) {
				return Promise.resolve(null);
			}
			if (mine) {
				return mine;
			}
			mine = idb('readonly', function (st) {
				return st.get(keyFor(C.user.id));
			}).then(function (k) {
				if (k && k.priv) {
					return k;
				}
				return subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']).then(function (kp) {
					return subtle.exportKey('raw', kp.publicKey).then(function (raw) {
						var rec = { kid: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), priv: kp.privateKey, pub: b64(raw), sent: 0 };
						return idb('readwrite', function (st) {
							return st.put(rec, keyFor(C.user.id));
						}).then(function () {
							return rec;
						});
					});
				});
			}).then(function (rec) {
				// server: raz za deň (ak ho medzitým odstránil, napr. pri viac ako 10 zariadeniach, znova ho dostane)
				if (Date.now() - (rec.sent || 0) > 86400000) {
					var label = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
					api('e2e/key', { method: 'POST', body: { kid: rec.kid, pub: rec.pub, label: label + ' · ' + location.host } }).then(function () {
						rec.sent = Date.now();
						idb('readwrite', function (st) {
							return st.put(rec, keyFor(C.user.id));
						});
					}, function () {});
				}
				return rec;
			}).catch(function () {
				mine = null;
				return null;
			});
			return mine;
		};
		var info = enc.encode('my-chat-e2e-v1');
		var kek = function (privKey, pubRaw, salt, usage) {
			return subtle.importKey('raw', pubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []).then(function (pub) {
				return subtle.deriveBits({ name: 'ECDH', public: pub }, privKey, 256);
			}).then(function (bits) {
				return subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
			}).then(function (hk) {
				return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: info }, hk, { name: 'AES-KW', length: 256 }, false, [usage]);
			});
		};
		var keyCache = {};
		var keysOf = function (room) {
			var c = keyCache[room];
			if (c && Date.now() - c.t < 60000) {
				return Promise.resolve(c.d);
			}
			return api('e2e/keys?room=' + room).then(function (d) {
				keyCache[room] = { t: Date.now(), d: d };
				return d;
			});
		};
		var encrypt = function (room, text, keysD) {
			return ensure().then(function (me) {
				if (!me) {
					throw new Error('Tento prehliadač nevie šifrovať (potrebuje HTTPS a moderný prehliadač).');
				}
				return keysD || keysOf(room);
			}).then(function (d) {
				if (!d.keys.length) {
					throw new Error('Nikto z rozhovoru zatiaľ nemá kľúč.');
				}
				var iv = crypto.getRandomValues(new Uint8Array(12));
				var cek, eph, epkRaw, ct;
				return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']).then(function (k) {
					cek = k;
					return subtle.encrypt({ name: 'AES-GCM', iv: iv }, cek, enc.encode(text));
				}).then(function (c) {
					ct = c;
					return subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
				}).then(function (kp) {
					eph = kp;
					return subtle.exportKey('raw', kp.publicKey);
				}).then(function (raw) {
					epkRaw = raw;
					var wrapped = {};
					return Promise.all(d.keys.map(function (k) {
						return kek(eph.privateKey, unb64(k.pub), epkRaw, 'wrapKey').then(function (kk) {
							return subtle.wrapKey('raw', cek, kk, 'AES-KW');
						}).then(function (w) {
							wrapped[k.kid] = b64(w);
						});
					})).then(function () {
						return { payload: JSON.stringify({ v: 1, e: b64(epkRaw), i: b64(iv), c: b64(ct), k: wrapped }), missing: d.missing || [] };
					});
				});
			});
		};
		// kľúč zálohy obnovený heslom (číta aj staršie správy), uložený v tomto prehliadači
		var bkP = null;
		var backupKey = function () {
			if (!ok || !C.user) {
				return Promise.resolve(null);
			}
			bkP = bkP || idb('readonly', function (st) {
				return st.get('b' + C.user.id);
			}).then(function (r) {
				return r && r.priv ? r : null;
			}, function () {
				return null;
			});
			return bkP;
		};
		// obálka správy pre kľúč: v k (pri odoslaní) alebo v x (doplnená neskôr pre zálohu)
		var cekFor = function (p, key, extractable) {
			var w, epk;
			if (p.k && p.k[key.kid]) {
				w = p.k[key.kid];
				epk = unb64(p.e);
			} else if (p.x && p.x[key.kid]) {
				w = p.x[key.kid].w;
				epk = unb64(p.x[key.kid].e);
			} else {
				return Promise.reject(new Error('nokey'));
			}
			return kek(key.priv, epk, epk, 'unwrapKey').then(function (kk) {
				return subtle.unwrapKey('raw', unb64(w), kk, 'AES-KW', { name: 'AES-GCM' }, !!extractable, ['decrypt']);
			});
		};
		var decrypt = function (payload) {
			var p;
			try {
				p = JSON.parse(payload);
			} catch (e) {
				return Promise.resolve(null);
			}
			var open = function (key) {
				return cekFor(p, key).then(function (cek) {
					return subtle.decrypt({ name: 'AES-GCM', iv: unb64(p.i) }, cek, unb64(p.c));
				}).then(function (pt) {
					return dec.decode(pt);
				});
			};
			return ensure().then(function (me) {
				if (!me) {
					throw new Error('nokey');
				}
				return open(me);
			}).catch(function () {
				return backupKey().then(function (bk) {
					return bk ? open(bk) : null;
				});
			}).catch(function () {
				return null;
			});
		};
		// --- záloha kľúča heslom (PBKDF2 600 000 opakovaní + AES-GCM, všetko v prehliadači)
		var ITER = 600000;
		var passKey = function (pass, salt, iter) {
			return subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']).then(function (pk) {
				return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iter }, pk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
			});
		};
		var saveBk = function (rec) {
			bkP = null;
			return idb('readwrite', function (st) {
				return st.put(rec, 'b' + C.user.id);
			});
		};
		var backupCreate = function (pass) {
			var kp, pubRaw, salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
			var kid = 'bk' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36);
			return subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']).then(function (k) {
				kp = k;
				return subtle.exportKey('raw', kp.publicKey);
			}).then(function (raw) {
				pubRaw = raw;
				return Promise.all([subtle.exportKey('pkcs8', kp.privateKey), passKey(pass, salt, ITER)]);
			}).then(function (r) {
				return subtle.encrypt({ name: 'AES-GCM', iv: iv }, r[1], r[0]);
			}).then(function (ct) {
				return api('e2e/backup', { method: 'POST', body: { kid: kid, pub: b64(pubRaw), salt: b64(salt), iv: b64(iv), ct: b64(ct), iter: ITER } });
			}).then(function () {
				keyCache = {}; // ďalšie správy sa zašifrujú aj pre zálohu
				return saveBk({ kid: kid, priv: kp.privateKey, pub: b64(pubRaw) });
			}).then(function () {
				return { kid: kid, pub: b64(pubRaw) };
			});
		};
		var backupRestore = function (pass) {
			var b;
			return api('e2e/backup').then(function (d) {
				b = d;
				return passKey(pass, unb64(b.salt), +b.iter);
			}).then(function (k) {
				return subtle.decrypt({ name: 'AES-GCM', iv: unb64(b.iv) }, k, unb64(b.ct)).catch(function () {
					throw new Error('Nesprávne heslo zálohy.');
				});
			}).then(function (pkcs8) {
				return subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
			}).then(function (priv) {
				return saveBk({ kid: b.kid, priv: priv, pub: b.pub });
			});
		};
		// doplní staršie správy do zálohy: obálku pre kľúč zálohy pridá tento prehliadač (ten, čo ich vie prečítať)
		var backupFill = function (bkPub, progress) {
			var total = 0, after = 0;
			var step = function () {
				return api('e2e/pending?after=' + after).then(function (d) {
					after = d.next;
					return ensure().then(function (me) {
						return backupKey().then(function (bk) {
							var out = [];
							return Promise.all(d.items.map(function (it) {
								var p;
								try {
									p = JSON.parse(it.p);
								} catch (e) {
									return null;
								}
								var mine = me && ((p.k && p.k[me.kid]) || (p.x && p.x[me.kid])) ? me : bk && bk.kid !== undefined && p.x && p.x[bk.kid] ? bk : null;
								if (!mine) {
									return null;
								}
								var eph, ephRaw, cek;
								return cekFor(p, mine, true).then(function (c) {
									cek = c;
									return subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
								}).then(function (kp) {
									eph = kp;
									return subtle.exportKey('raw', kp.publicKey);
								}).then(function (raw) {
									ephRaw = raw;
									return kek(eph.privateKey, unb64(bkPub), ephRaw, 'wrapKey');
								}).then(function (kk) {
									return subtle.wrapKey('raw', cek, kk, 'AES-KW');
								}).then(function (w) {
									out.push({ id: it.id, e: b64(ephRaw), w: b64(w) });
								}).catch(function () {});
							})).then(function () {
								return out.length ? api('e2e/rewrap', { method: 'POST', body: { items: out } }) : { done: 0 };
							});
						});
					}).then(function (r) {
						total += r.done || 0;
						if (progress) {
							progress(total);
						}
						return after ? step() : total;
					});
				});
			};
			return step();
		};
		var myKid = function () {
			return ensure().then(function (me) {
				return me ? me.kid : '';
			});
		};
		// 1.0.20: kľúče starších správ pre neskorších členov – obálku pre ich verejný kľúč pridá tento prehliadač
		var shareBusy = {};
		var share = function (room) {
			if (!ok || !C.user || shareBusy[room]) {
				return Promise.resolve(0);
			}
			shareBusy[room] = 1;
			return api('e2e/share?room=' + room).then(function (d) {
				if (!d.items || !d.items.length) {
					return 0;
				}
				return Promise.all([ensure(), backupKey()]).then(function (ks) {
					var me = ks[0], bk = ks[1];
					var out = [];
					return Promise.all(d.items.map(function (it) {
						var p;
						try {
							p = JSON.parse(it.p);
						} catch (e) {
							return null;
						}
						var key = me && ((p.k && p.k[me.kid]) || (p.x && p.x[me.kid])) ? me : bk && p.x && p.x[bk.kid] ? bk : null;
						if (!key) {
							return null;
						}
						return cekFor(p, key, true).then(function (cek) {
							return Promise.all((it.need || []).map(function (n) {
								var eph, ephRaw;
								return subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']).then(function (kp) {
									eph = kp;
									return subtle.exportKey('raw', kp.publicKey);
								}).then(function (raw) {
									ephRaw = raw;
									return kek(eph.privateKey, unb64(n.pub), ephRaw, 'wrapKey');
								}).then(function (kk) {
									return subtle.wrapKey('raw', cek, kk, 'AES-KW');
								}).then(function (w) {
									out.push({ id: it.id, kid: n.kid, e: b64(ephRaw), w: b64(w) });
								}).catch(function () {});
							}));
						}).catch(function () {});
					})).then(function () {
						return out.length ? api('e2e/share', { method: 'POST', body: { room: room, items: out } }).then(function (r) {
							return r.done || 0;
						}) : 0;
					});
				});
			}).catch(function () {
				return 0;
			}).then(function (n) {
				shareBusy[room] = 0;
				return n;
			});
		};
		// môj verejný kľúč musí byť na serveri hneď (šifrovaný hovor: ostatní mi pošlú kľúč hovoru)
		var publish = function () {
			return ensure().then(function (rec) {
				if (!rec || rec.sent) {
					return rec;
				}
				var label = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
				return api('e2e/key', { method: 'POST', body: { kid: rec.kid, pub: rec.pub, label: label + ' · ' + location.host } }).then(function () {
					rec.sent = Date.now();
					return rec;
				});
			});
		};
		return { ok: ok, ensure: ensure, publish: publish, encrypt: encrypt, decrypt: decrypt, prefetch: keysOf, backupCreate: backupCreate, backupRestore: backupRestore, backupFill: backupFill, backupKey: backupKey, myKid: myKid, share: share };
	})();
	// pozadie aplikácie (0.72.0): obrázok dňa, vlastný obrázok alebo gradient z jednej farby.
	// Gradient: svetlý odtieň s prímesou bielej, tvoja farba, tmavý odtieň s prímesou čiernej
	// a dve rozmazané svetlá navrchu (miešané v OKLab, aby prechod v strede nezošedol).
	var bgGrad = function (c) {
		c = /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#3b6fd8';
		var mx = function (a, w) {
			return 'color-mix(in oklab, ' + c + ' ' + a + '%, ' + w + ')';
		};
		return 'radial-gradient(ellipse 70% 60% at 12% 8%, ' + mx(55, 'white') + ' 0%, transparent 60%),' +
			'radial-gradient(ellipse 60% 55% at 92% 28%, ' + mx(80, 'white') + ' 0%, transparent 65%),' +
			'radial-gradient(ellipse 80% 70% at 80% 100%, ' + mx(28, 'black') + ' 0%, transparent 70%),' +
			'linear-gradient(150deg, ' + mx(70, 'white') + ' 0%, ' + c + ' 42%, ' + mx(55, 'black') + ' 78%, ' + mx(30, 'black') + ' 100%)';
	};
	var applyBg = function (p) {
		var box = APP && root.querySelector('.myc-bg');
		if (!box) {
			return;
		}
		var mode = p.bg || 'day';
		var v = S.dayBg || '';
		if (mode === 'own' && p.bgurl) {
			v = 'url("' + String(p.bgurl).replace(/"/g, '%22') + '")';
		} else if (mode === 'grad') {
			v = bgGrad(p.bgcol);
		} else {
			mode = 'day';
		}
		box.style.backgroundImage = v;
		if (v) {
			root.style.setProperty('--myc-day', v);
		} else {
			root.style.removeProperty('--myc-day');
		}
		root.classList.toggle('myc-bg-own', mode === 'own');
		root.classList.toggle('myc-bg-grad', mode === 'grad');
		var eye = root.querySelector('.myc-peekb');
		if (eye) {
			var t = mode === 'day' ? 'Podrž a uvidíš celý obrázok dňa' : 'Podrž a uvidíš celé pozadie';
			eye.title = t;
			eye.setAttribute('aria-label', t);
		}
	};
	var applySize = function (pp) {
		var p = pp || (S.draftP && root.classList.contains('myc-setmode') ? S.draftP : null) || myPrefs(); // v nastaveniach platí rozpracovaný (neuložený) vzhľad
		var sz = p.size || 'm';
		root.classList.toggle('myc-size-s', sz === 's');
		root.classList.toggle('myc-size-l', sz === 'l');
		// téma, hustota a medzera medzi správami (len pre mňa)
		var th = p.theme || 'dark';
		if (th === 'auto') {
			th = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
		}
		root.classList.toggle('myc-th-light', th === 'light');
		root.classList.toggle('myc-th-black', th === 'black');
		document.documentElement.classList.toggle('myc-light', th === 'light');
		var dn = p.density || 'normal';
		root.classList.toggle('myc-dn-cozy', dn === 'cozy');
		root.classList.toggle('myc-dn-compact', dn === 'compact');
		root.style.setProperty('--myc-gap', (p.gap === undefined || p.gap === '' ? 6 : +p.gap) + 'px');
		root.classList.toggle('myc-nopv', p.link_pv !== undefined && !+p.link_pv);
		// prístupnosť
		var mo = p.a11y_motion || 'auto';
		root.classList.toggle('myc-a11y-motion', mo === 'reduce' || (mo === 'auto' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches));
		root.classList.toggle('myc-a11y-hc', !!+p.a11y_hc);
		root.classList.toggle('myc-a11y-big', !!+p.a11y_big);
		root.classList.toggle('myc-a11y-ul', !!+p.a11y_ul);
		root.classList.toggle('myc-a11y-names', !!+p.a11y_names);
		// 1.0.0: jednotný vzhľad smajlíkov (Noto Color Emoji z Google Fonts) – rovnaké na Windows, Androide aj iPhone, aj vlajky
		var noto = (p.emo_font || 'noto') === 'noto';
		root.classList.toggle('myc-noto', noto);
		document.documentElement.classList.toggle('myc-noto-on', noto); // ponuka smajlíkov je mimo root
		if (noto && !document.getElementById('myc-noto-css')) {
			var nl = document.createElement('link');
			nl.id = 'myc-noto-css';
			nl.rel = 'stylesheet';
			nl.href = 'https://fonts.googleapis.com/css2?family=Noto+Color+Emoji&display=swap';
			document.head.appendChild(nl);
		}
		root.classList.toggle('myc-emo-s', p.emo_size === 's');
		root.classList.toggle('myc-emo-l', p.emo_size === 'l');
		applyBg(p);
	};
	if (window.matchMedia) {
		try {
			window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', function () {
				applySize();
			});
		} catch (e) {}
	}
	var hhmm = function (t) {
		var d = new Date(t * 1000);
		return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
	};
	// 1.0.2: deň správy – D.M.YYYY, pre dnes a včera slovom
	var dayKey = function (t) {
		var d = new Date(t * 1000);
		return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
	};
	var dayLabel = function (t) {
		var d = new Date(t * 1000);
		var now = new Date();
		var y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
		if (dayKey(t) === dayKey(now.getTime() / 1000)) {
			return 'Dnes';
		}
		if (dayKey(t) === dayKey(y.getTime() / 1000)) {
			return 'Včera';
		}
		return d.getDate() + '.' + (d.getMonth() + 1) + '.' + d.getFullYear();
	};
	// oddeľovač dňa medzi správami (— Dnes —, — Včera —, — 27.11.2026 —); prepočíta sa po každej zmene zoznamu
	var DaySep = {
		q: 0,
		run: function () {
			DaySep.q = 0;
			document.querySelectorAll('.myc-msgs:not(.myc-th-root)').forEach(function (c) {
				var sc = c;
				while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) {
					sc = sc.parentElement;
				}
				if (sc === document.body) {
					sc = null;
				}
				var atBot = sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 8;
				var anchor = null, aOff = 0;
				var changed = false;
				var used = [];
				var last = null;
				Array.prototype.slice.call(c.children).forEach(function (n) {
					if (!n.classList.contains('myc-m') || !n.dataset.t) {
						return;
					}
					var t = +n.dataset.t;
					var k = dayKey(t);
					if (k !== last) {
						var pv = n.previousElementSibling;
						var sep = pv && pv.classList.contains('myc-dsep') && pv.dataset.k === k ? pv : null;
						if (!sep) {
							if (sc && !anchor) {
								anchor = n;
								aOff = n.getBoundingClientRect().top;
							}
							sep = el('div', 'myc-dsep');
							sep.dataset.k = k;
							sep.setAttribute('role', 'separator');
							c.insertBefore(sep, n);
							changed = true;
						}
						// 1.0.10: pás cez celú šírku – DNES / VČERA / deň v týždni + celý dátum
						var lb = dayLabel(t);
						var dd = new Date(t * 1000);
						var wd = ['nedeľa', 'pondelok', 'utorok', 'streda', 'štvrtok', 'piatok', 'sobota'][dd.getDay()];
						var full = dd.getDate() + '. ' + (dd.getMonth() + 1) + '. ' + dd.getFullYear();
						var big = /^\d/.test(lb) ? wd : lb;
						var sm = /^\d/.test(lb) ? full : wd + ' ' + full;
						if (sep.dataset.lb !== big + '|' + sm) {
							sep.dataset.lb = big + '|' + sm;
							sep.textContent = '';
							sep.appendChild(el('b', '', big));
							sep.appendChild(el('small', '', sm));
							sep.setAttribute('aria-label', big + ', ' + sm);
						}
						used.push(sep);
						n.classList.remove('cont'); // prvá správa dňa vždy s menom a avatarom
						last = k;
					}
				});
				c.querySelectorAll(':scope > .myc-dsep').forEach(function (x) {
					if (used.indexOf(x) < 0) {
						x.remove();
						changed = true;
					}
				});
				if (changed && sc) {
					if (atBot) {
						sc.scrollTop = sc.scrollHeight;
					} else if (anchor && anchor.isConnected) {
						sc.scrollTop += anchor.getBoundingClientRect().top - aOff; // obsah neposkočí
					}
				}
			});
		},
		mark: function () {
			if (!DaySep.q) {
				DaySep.q = requestAnimationFrame(DaySep.run);
			}
		}
	};
	setInterval(DaySep.mark, 60000); // o polnoci: Dnes → Včera
	// text s klikateľnými odkazmi (len http a https), všetko ostatné ako čistý text
	// zväčšený náhľad obrázka na celú obrazovku, klik alebo Esc ho zavrie
	var lightbox = function (href) {
		var ov = document.createElement('div');
		ov.className = 'myc-lightbox';
		var big = document.createElement('img');
		big.src = href;
		big.alt = 'Obrázok';
		var dl = document.createElement('a');
		dl.href = href;
		dl.target = '_blank';
		dl.rel = 'noopener';
		dl.className = 'myc-lb-open';
		dl.textContent = 'Otvoriť originál ↗';
		ov.appendChild(big);
		ov.appendChild(dl);
		var close = function () {
			ov.remove();
			document.removeEventListener('keydown', esc);
		};
		var esc = function (e2) {
			if (e2.key === 'Escape') {
				close();
			}
		};
		ov.addEventListener('click', function (e2) {
			if (e2.target !== dl) {
				close();
			}
		});
		document.addEventListener('keydown', esc);
		document.body.appendChild(ov);
	};
	// 1.0.20: šifrované správy, ktoré tento prehliadač zatiaľ neprečítal – každých 20 s skúsi znova (kľúč mohol prísť)
	var E2Er = {
		w: {},
		tm: 0,
		add: function (id, fn) {
			E2Er.w[id] = fn;
			if (!E2Er.tm) {
				E2Er.tm = setInterval(E2Er.run, 20000);
			}
		},
		run: function () {
			var ids = Object.keys(E2Er.w).slice(0, 100);
			if (!ids.length) {
				clearInterval(E2Er.tm);
				E2Er.tm = 0;
				return;
			}
			if (document.hidden) {
				return;
			}
			api('e2e/msgs?ids=' + ids.join(',')).then(function (d) {
				ids.forEach(function (id) {
					var p = d.p && d.p[id];
					var fn = E2Er.w[id];
					if (!fn) {
						return;
					}
					if (!p) {
						delete E2Er.w[id];
						return;
					}
					fn(p).then(function (ok) {
						if (ok) {
							delete E2Er.w[id];
						}
					});
				});
			}, function () {});
		}
	};
	// 1.0.20: každú minútu (a po načítaní) pošli kľúče správ v šifrovaných miestnostiach členom, ktorým chýbajú
	var e2eShareAll = function () {
		if (!S.me || S.me.guest || document.hidden || !E2E.ok) {
			return;
		}
		(S.rooms || []).filter(function (r) {
			return r && r.e2ee;
		}).slice(0, 20).reduce(function (pr, r) {
			return pr.then(function () {
				return E2E.share(r.id);
			});
		}, Promise.resolve());
	};
	setTimeout(e2eShareAll, 8000);
	setInterval(e2eShareAll, 60000);
	// náhľady cudzích odkazov (obrázok, GIF, karta stránky): server ich stiahne a uloží, čitateľ cudzí web nevolá
	var Pv = {
		cache: {},
		q: [],
		busy: 0,
		ext: /https?:\/\/[^\s<>"]+/i,
		attach: function (m, x) {
			if (!m.id || m.id < 0 || (m.e2e && !m.e2u) || m.del || !m.text || (myPrefs().link_pv !== undefined && !+myPrefs().link_pv) || Saver.on()) {
				return;
			}
			var u = (m.text.match(/https?:\/\/[^\s<>"]+/gi) || []).filter(function (h) {
				return !/^https?:\/\/([a-z0-9-]+\.)*hedlajner\.sk\/wp-content\/uploads\//i.test(h);
			});
			if (!u.length) {
				return;
			}
			var box = el('div', 'myc-pvs');
			x.appendChild(box);
			if (Pv.cache[m.id]) {
				Pv.draw(box, Pv.cache[m.id], x);
				return;
			}
			Pv.q.push([m.id, box, x, m.e2u ? { room: m.room, urls: u.slice(0, 2) } : null]);
			Pv.next();
		},
		next: function () {
			if (Pv.busy >= 2 || !Pv.q.length) {
				return;
			}
			var j = Pv.q.shift();
			Pv.busy++;
			(j[3] ? api('preview-url', { method: 'POST', body: j[3] }) : api('preview/' + j[0])).then(function (d) {
				Pv.cache[j[0]] = d.items || [];
				Pv.draw(j[1], Pv.cache[j[0]], j[2]);
			}, function () {
				Pv.cache[j[0]] = [];
			}).then(function () {
				Pv.busy--;
				Pv.next();
			});
		},
		draw: function (box, items, x) {
			box.innerHTML = '';
			items.forEach(function (it) {
				if (it.kind === 'image' && it.img) {
					var a = el('a', 'myc-imga myc-pvimg');
					a.href = it.img;
					a.title = 'Zväčšiť obrázok · ' + it.site;
					var im = el('img', 'myc-imgmsg');
					im.src = it.img;
					im.alt = it.title || 'Obrázok';
					im.loading = 'lazy';
					if (it.w && it.h) {
						im.width = it.w;
						im.height = it.h;
					}
					a.appendChild(im);
					a.addEventListener('click', function (ev) {
						ev.preventDefault();
						lightbox(it.img);
					});
					box.appendChild(a);
					// správa len s odkazom na obrázok: odkaz netreba ukazovať dvakrát
					x.querySelectorAll('a').forEach(function (l) {
						if (l.href === it.url && !l.querySelector('img') && x.textContent.trim() === l.textContent.trim()) {
							l.classList.add('myc-pvhide');
						}
					});
					return;
				}
				if (it.kind === 'mydlv' && it.api) {
					// video zdieľané z My Downloader (Hedlajner NAS): náhľad s ▶, klik ho prehrá priamo v správe (prihlásení; od 1.0.26 aj hostia v miestnostiach „vidia aj neprihlásení“)
					var dv = el('div', 'myc-yt myc-nasv');
					// 0.75.5: hneď náš prehrávač (ako pri ostatných videách) s náhľadom; video sa z NAS pripraví až pri prvom prehratí
					var db = videoPlayer('', { poster: it.img || '', resolve: function (done, status) {
						var tries = 0;
						var tick = function () {
							// 1.0.26: neprihlásený pošle miestnosť (video sa mu prehrá len v miestnosti, ktorú vidia aj neprihlásení)
							fetch(it.api + (C.user ? '' : (it.api.indexOf('?') < 0 ? '?' : '&') + 'room=' + (S.room || 0)), { credentials: 'include', headers: C.user ? { 'X-WP-Nonce': C.nonce } : {} }).then(function (r) { return r.json(); }).then(function (d) {
								if (d && d.ready && d.src && d.audio) {
									var au = el('audio');
									au.controls = true;
									au.autoplay = true;
									au.src = d.src;
									au.style.cssText = 'display:block;width:100%';
									db.replaceWith(au);
									return;
								}
								if (d && d.ready && d.src) {
									done(d.src);
									return;
								}
								if (d && d.code === 'rest_cookie_invalid_nonce' && C.user && !tick.re) {
									tick.re = 1; // 1.0.27: vypršaný nonce po dlhej nečinnosti – obnoviť a skúsiť znova
									Nonce.refresh().then(tick);
									return;
								}
								if (d && d.code) {
									done(null, d.message || 'Video nie je dostupné');
									return;
								}
								status((d && d.progress) || 'Načítavam z NAS…');
								if (tries++ < 120) {
									setTimeout(tick, 2500);
								} else {
									done(null, 'Video sa nepodarilo načítať');
								}
							}, function () {
								if (tries++ < 120) {
									setTimeout(tick, 5000);
								} else {
									done(null, 'Video sa nepodarilo načítať');
								}
							});
						};
						tick();
					} });
					db.setAttribute('aria-label', 'Video: ' + (it.title || 'video'));
					dv.appendChild(db);
					var dl = el('a', 'yl');
					dl.href = it.url;
					dl.target = '_blank';
					dl.rel = 'noopener';
					dl.title = 'Otvoriť video na stránke';
					dl.appendChild(el('small', '', '🎬 Hedlajner NAS' + (it.desc ? ' · ' + it.desc : '')));
					var dt = el('b');
					dt.textContent = it.title || it.url;
					dl.appendChild(dt);
					dv.appendChild(dl);
					box.appendChild(dv);
					x.querySelectorAll('a').forEach(function (l) {
						var xc = x.cloneNode(true);
						xc.querySelectorAll('.myc-pvs, .t, .myc-edt, small').forEach(function (z) {
							z.remove();
						});
						if (l.href === it.url && !box.contains(l) && xc.textContent.trim() === l.textContent.trim()) {
							l.classList.add('myc-pvhide'); // správa len s odkazom: odkaz je v karte
						}
					});
					return;
				}
				if (it.kind === 'yt' && it.yt) {
					// YouTube: náhľad s ▶, klik spustí video priamo v správe (youtube-nocookie až po kliku)
					var yv = el('div', 'myc-yt' + (it.short ? ' short' : ''));
					var yb = el('button', 'pl');
					yb.type = 'button';
					yb.title = 'Prehrať video tu v chate';
					yb.setAttribute('aria-label', 'Prehrať video: ' + (it.title || 'YouTube'));
					if (it.img) {
						var yi = el('img');
						yi.src = it.img;
						yi.alt = '';
						yi.loading = 'lazy';
						yb.appendChild(yi);
					}
					yb.appendChild(el('span', 'ic', '▶'));
					yb.addEventListener('click', function () {
						var fr = el('iframe');
						fr.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(it.yt) + '?autoplay=1&rel=0';
						fr.title = it.title || 'YouTube';
						fr.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
						fr.allowFullscreen = true;
						fr.referrerPolicy = 'strict-origin-when-cross-origin';
						yb.replaceWith(fr);
					});
					yv.appendChild(yb);
					var ya = el('a', 'yl');
					ya.href = it.url;
					ya.target = '_blank';
					ya.rel = 'nofollow noopener noreferrer ugc';
					ya.title = 'Otvoriť na YouTube';
					ya.appendChild(el('small', '', '▶ YouTube' + (it.desc ? ' · ' + it.desc : '')));
					var yt0 = el('b');
					yt0.textContent = it.title || it.url;
					ya.appendChild(yt0);
					yv.appendChild(ya);
					box.appendChild(yv);
					x.querySelectorAll('a').forEach(function (l) {
						var xc = x.cloneNode(true);
						xc.querySelectorAll('.myc-pvs, .t, .myc-edt, small').forEach(function (z) {
							z.remove();
						});
						if (l.href === it.url && !box.contains(l) && xc.textContent.trim() === l.textContent.trim()) {
							l.classList.add('myc-pvhide'); // správa len s odkazom: odkaz je v karte
						}
					});
					return;
				}
				var c = el('a', 'myc-lcard');
				c.href = it.url;
				c.target = '_blank';
				c.rel = 'nofollow noopener noreferrer ugc';
				if (it.img) {
					var th = el('img');
					th.src = it.img;
					th.alt = '';
					th.loading = 'lazy';
					c.appendChild(th);
				}
				var t = el('span', 'lt'); // nie .t – to je čas správy (hľadá ho časovač)
				t.appendChild(el('small', '', ''));
				t.firstChild.textContent = it.site || '';
				var b = el('b');
				b.textContent = it.title || it.url;
				t.appendChild(b);
				if (it.desc) {
					var dd = el('span', 'ld');
					dd.textContent = it.desc;
					t.appendChild(dd);
				}
				c.appendChild(t);
				box.appendChild(c);
			});
			if (!items.length) {
				box.remove();
			}
		}
	};
	// formátovanie správ (0.76.0): *tučné* **tučné** _kurzíva_ ~prečiarknuté~ `kód` ```blok kódu``` ||spoiler||
	// odkazy sa neformátujú (podčiarkovníky v adresách), vnútri značiek fungujú odkazy aj smajlíky
	var FMT_URL = /https?:\/\/[^\s<>"]+/y;
	var fmtWord = function (c) {
		return !!c && /[0-9A-Za-z\u00C0-\u024F]/.test(c);
	};
	var fillText = function (node, text) {
		text = String(text || '');
		// 1.0.53: rozbaľovací blok [[+ Nadpis]] … [[/+]] (napr. ďalšie zdroje pri správe z RSS)
		var fold = /\[\[\+ ([^\]\n]{1,80})\]\]\n?([\s\S]*?)\n?\[\[\/\+\]\]/.exec(text);
		if (fold) {
			fillText(node, text.slice(0, fold.index));
			var dt = el('details', 'myc-fold');
			dt.appendChild(el('summary', '', fold[1]));
			var db = el('div', 'myc-fold-b');
			fillText(db, fold[2]);
			dt.appendChild(db);
			dt.addEventListener('click', function (e) {
				e.stopPropagation();
			});
			node.appendChild(dt);
			fillText(node, text.slice(fold.index + fold[0].length).replace(/^\n/, ''));
			return;
		}
		if (!/[*_~`|]/.test(text)) {
			fillPlain(node, text);
			return;
		}
		var buf = '';
		var flush = function () {
			if (buf) {
				fillPlain(node, buf);
				buf = '';
			}
		};
		var i = 0, n = text.length;
		while (i < n) {
			var ch = text[i];
			if (ch === 'h') {
				FMT_URL.lastIndex = i;
				var um = FMT_URL.exec(text);
				if (um && (i === 0 || !fmtWord(text[i - 1]))) {
					buf += um[0];
					i += um[0].length;
					continue;
				}
			}
			if (ch === '`') {
				if (text.substr(i, 3) === '```') {
					var ce = text.indexOf('```', i + 3);
					if (ce > i + 3) {
						var body = text.slice(i + 3, ce).replace(/^[a-z0-9+#-]{1,15}\n/i, '').replace(/^\n|\n$/g, '');
						if (body) {
							flush();
							var pre = el('pre', 'myc-fpre');
							pre.textContent = body;
							node.appendChild(pre);
							i = ce + 3;
							if (text[i] === '\n') {
								i++;
							}
							continue;
						}
					}
				} else {
					var ie = text.indexOf('`', i + 1);
					var inner = ie > i + 1 ? text.slice(i + 1, ie) : '';
					if (inner && inner.indexOf('\n') < 0) {
						flush();
						var cd = el('code', 'myc-fcode');
						cd.textContent = inner;
						node.appendChild(cd);
						i = ie + 1;
						continue;
					}
				}
			}
			if (ch === '|' && text[i + 1] === '|') {
				var se = text.indexOf('||', i + 2);
				var sin = se > i + 2 ? text.slice(i + 2, se) : '';
				if (sin.trim()) {
					flush();
					var sp = el('span', 'myc-spoil');
					sp.tabIndex = 0;
					sp.setAttribute('role', 'button');
					sp.title = 'Spoiler – ťukni a ukáže sa';
					sp.setAttribute('aria-label', 'Skrytý text (spoiler), ťukni a ukáže sa');
					fillText(sp, sin);
					var reveal = function (ev) {
						if (!this.classList.contains('open')) {
							ev.preventDefault();
							ev.stopPropagation();
							this.classList.add('open');
							this.removeAttribute('role');
							this.removeAttribute('aria-label');
							this.title = '';
						}
					};
					sp.addEventListener('click', reveal);
					sp.addEventListener('keydown', function (ev) {
						if (ev.key === 'Enter' || ev.key === ' ') {
							reveal.call(this, ev);
						}
					});
					node.appendChild(sp);
					i = se + 2;
					continue;
				}
			}
			if ((ch === '*' || ch === '_' || ch === '~') && !fmtWord(text[i - 1])) {
				var dl = text[i + 1] === ch ? ch + ch : ch;
				var st = i + dl.length;
				if (text[st] && !/\s/.test(text[st])) {
					var j = st, en = -1;
					while ((j = text.indexOf(dl, j + 1)) > 0) {
						if (text.slice(st, j).indexOf('\n') >= 0) {
							break;
						}
						if (!/\s/.test(text[j - 1]) && !fmtWord(text[j + dl.length]) && text[j + dl.length] !== ch) {
							en = j;
							break;
						}
					}
					if (en > st) {
						flush();
						var tg = ch === '~' ? 's' : ch === '_' && dl.length === 1 ? 'em' : 'strong';
						var fe = el(tg, 'myc-f');
						fillText(fe, text.slice(st, en));
						node.appendChild(fe);
						i = en + dl.length;
						continue;
					}
				}
			}
			buf += ch;
			i++;
		}
		flush();
	};
	// lišta formátovania nad poľom (0.76.0): ukáže sa pri označenom texte; Ctrl+B tučné, Ctrl+I kurzíva
	var FMT_BTNS = [['**', 'B', 'Tučné (Ctrl+B)'], ['_', 'I', 'Kurzíva (Ctrl+I)'], ['~', 'S', 'Prečiarknuté'], ['`', '</>', 'Kód'], ['||', '◼', 'Spoiler – skrytý text']];
	var fmtWrap = function (ta, mk) {
		var a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
		if (a === b) {
			return false;
		}
		// bez medzier na krajoch výberu
		while (a < b && /\s/.test(v[a])) {
			a++;
		}
		while (b > a && /\s/.test(v[b - 1])) {
			b--;
		}
		var sel = v.slice(a, b);
		if (!sel) {
			return false;
		}
		var L = mk, R = mk;
		if (mk === '`' && sel.indexOf('\n') >= 0) {
			L = '```\n';
			R = '\n```';
		}
		var nv, na, nb;
		if (v.slice(a - L.length, a) === L && v.slice(b, b + R.length) === R) {
			// už naformátované: zruší sa
			nv = v.slice(0, a - L.length) + sel + v.slice(b + R.length);
			na = a - L.length;
			nb = na + sel.length;
		} else if (sel.slice(0, L.length) === L && sel.slice(-R.length) === R && sel.length > L.length + R.length) {
			var inner = sel.slice(L.length, sel.length - R.length);
			nv = v.slice(0, a) + inner + v.slice(b);
			na = a;
			nb = a + inner.length;
		} else {
			nv = v.slice(0, a) + L + sel + R + v.slice(b);
			na = a + L.length;
			nb = na + sel.length;
		}
		ta.focus();
		ta.value = nv;
		ta.setSelectionRange(na, nb);
		ta.dispatchEvent(new Event('input', { bubbles: true }));
		return true;
	};
	var fmtBar = function (ta) {
		var bar = el('div', 'myc-fmtbar');
		bar.setAttribute('role', 'toolbar');
		bar.setAttribute('aria-label', 'Formátovanie textu');
		FMT_BTNS.forEach(function (f) {
			var b = el('button', 'f' + FMT_BTNS.indexOf(f));
			b.type = 'button';
			b.textContent = f[1];
			b.title = f[2];
			b.setAttribute('aria-label', f[2]);
			// mousedown: pole nestratí výber
			b.addEventListener('mousedown', function (e) {
				e.preventDefault();
			});
			b.addEventListener('click', function (e) {
				e.preventDefault();
				fmtWrap(ta, f[0]);
				upd();
			});
			bar.appendChild(b);
		});
		var upd = function () {
			var on = document.activeElement === ta && ta.selectionStart !== ta.selectionEnd && !ta.disabled;
			if (on && !bar.parentNode && ta.parentNode) {
				ta.parentNode.classList.add('myc-fmthost');
				ta.parentNode.insertBefore(bar, ta);
			}
			bar.classList.toggle('on', on);
		};
		['select', 'keyup', 'mouseup', 'touchend', 'focus', 'blur', 'input'].forEach(function (ev) {
			ta.addEventListener(ev, function () {
				setTimeout(upd, 0);
			});
		});
		ta.addEventListener('keydown', function (e) {
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'b' || e.key === 'B' || e.key === 'i' || e.key === 'I')) {
				if (ta.selectionStart !== ta.selectionEnd) {
					e.preventDefault();
					fmtWrap(ta, /b/i.test(e.key) ? '**' : '_');
					upd();
				}
			}
		});
	};
	// text bez značiek formátovania (náhľady, upozornenia)
	var fmtStrip = function (t) {
		return String(t || '').replace(/```[a-z0-9+#-]{0,15}\n?([\s\S]*?)```/gi, '$1').replace(/\|\|([^|]+)\|\|/g, '▒▒▒').replace(/(^|[^0-9A-Za-z\u00C0-\u024F])(\*\*|\*|__|_|~~|~|`)(\S(?:[^\n]*?\S)?)\2(?![0-9A-Za-z\u00C0-\u024F])/g, '$1$3');
	};
	var fillPlain = function (node, text) {
		var re = /https?:\/\/[^\s<>"]+/g;
		var last = 0;
		var m;
		while ((m = re.exec(text))) {
			if (m.index > last) {
				Emo.text(node, text.slice(last, m.index));
			}
			var a = document.createElement('a');
			a.href = m[0];
			a.target = '_blank';
			a.rel = 'nofollow noopener noreferrer ugc';
			// GIF alebo nálepka z KLIPY (0.81.0): obrázok priamo v správe
			if (/^https:\/\/([a-z0-9-]+\.)*klipy\.com\/\S+\.(gif|webp)(\?\S*)?$/i.test(m[0])) {
				(function (url) {
					var mk = function () {
						var gi = document.createElement('img');
						gi.src = url;
						gi.alt = 'GIF';
						gi.loading = 'lazy';
						gi.className = 'myc-imgmsg myc-gif';
						gi.addEventListener('click', function (ev) {
							ev.preventDefault();
							lightbox(url);
						});
						return gi;
					};
					node.appendChild(Saver.on() ? Saver.img(mk, 'GIF') : mk());
				}(m[0]));
				last = m.index + m[0].length;
				continue;
			}
			// obrázok uložený chatom (napr. od asistenta Hedlajner): ukáže sa priamo v správe
			var own = /^https:\/\/([a-z0-9-]+\.)*hedlajner\.sk\/wp-content\/uploads\/(my-chat-media|my-storage)\//i.test(m[0]);
			if (own && /\.(jpe?g|png|webp|gif)$/i.test(m[0]) && Saver.on()) {
				(function (url) {
					node.appendChild(Saver.img(function () {
						var a2 = document.createElement('a');
						a2.href = url;
						a2.className = 'myc-imga';
						a2.title = 'Zväčšiť obrázok';
						var im2 = document.createElement('img');
						im2.src = url;
						im2.alt = 'Obrázok';
						im2.className = 'myc-imgmsg';
						a2.appendChild(im2);
						a2.addEventListener('click', function (ev) {
							ev.preventDefault();
							lightbox(url);
						});
						return a2;
					}, /\.gif$/i.test(url) ? 'GIF' : 'Obrázok'));
				}(m[0]));
				last = m.index + m[0].length;
				continue;
			} else if (own && /\.(jpe?g|png|webp|gif)$/i.test(m[0])) {
				var im = document.createElement('img');
				im.src = m[0];
				im.alt = 'Obrázok';
				im.loading = 'lazy';
				im.className = 'myc-imgmsg';
				a.appendChild(im);
				a.className = 'myc-imga';
				a.title = 'Zväčšiť obrázok';
				a.addEventListener('click', function (ev) {
					ev.preventDefault();
					lightbox(this.href);
				});
			} else if (own && /\/hlasova-sprava-\d+s\.(webm|ogg|m4a|mp3)$/i.test(m[0])) {
				// hlasová správa: vlastný prehrávač
				node.appendChild(voicePlayer(m[0]));
				last = m.index + m[0].length;
				continue;
			} else if (own && /\.(mp4|webm|mov)$/i.test(m[0]) && !/\/my-chat-media\//.test(m[0])) {
				// video z My Storage: prehrávač priamo v správe
				node.appendChild(videoPlayer(m[0]));
				last = m.index + m[0].length;
				continue;
			} else if (own && /\.(mp3|ogg|wav|m4a)$/i.test(m[0])) {
				// hlasová odpoveď (napr. asistent Hedlajner cez ElevenLabs): karta s prehrávačom a prepisom (text za adresou)
				node.appendChild(ttsCard(m[0], text.slice(m.index + m[0].length)));
				last = text.length;
				break;
			} else if (own && /\/my-storage\//.test(m[0])) {
				// iný súbor z My Storage: karta s názvom a stiahnutím
				var fnm = m[0].split('/').pop();
				try {
					fnm = decodeURIComponent(fnm);
				} catch (x) {}
				a.className = 'myc-filecard';
				a.setAttribute('download', fnm);
				a.appendChild(el('span', 'i', /\.pdf$/i.test(fnm) ? '📕' : /\.(zip)$/i.test(fnm) ? '🗜️' : /\.(xlsx?|ods|csv)$/i.test(fnm) ? '📊' : /\.(docx?|odt|txt)$/i.test(fnm) ? '📝' : '📄'));
				var fi = el('span', 'n');
				fi.textContent = fnm;
				a.appendChild(fi);
				a.appendChild(el('span', 'd', 'Stiahnuť ⬇'));
			} else {
				a.textContent = m[0];
			}
			node.appendChild(a);
			last = m.index + m[0].length;
		}
		if (last < text.length) {
			Emo.text(node, text.slice(last));
		}
	};

	/* 1.0.54: rozšírenia z iných doplnkov – window.MYC_EXT = [ { tool: function (room, me) → {icon, title, click(room, btn)} | null, card: function (m, row) → Node | null } ]
	   skripty doplnkov sú v C.ext (filter myc_ext_scripts), pomocníci vo window.MYC_API */
	var extList = function () {
		return Array.isArray(window.MYC_EXT) ? window.MYC_EXT : [];
	};
	var extCard = function (m, row, x) {
		var list = extList();
		for (var i = 0; i < list.length; i++) {
			var n = null;
			try { n = list[i].card && list[i].card(m, row); } catch (er) { n = null; }
			if (n) {
				x.appendChild(n);
				return true;
			}
		}
		return false;
	};
	window.MYC_API = {
		cfg: function () { return C; },
		me: function () { return S.me; },
		room: function () { return roomById(S.room); },
		el: function (t, c, x) { return el(t, c, x); },
		toast: function (t) { toast(t); },
		text: function (node, t) { fillText(node, t); }
	};
	var roomById = function (id) {
		for (var i = 0; i < S.rooms.length; i++) {
			if (S.rooms[i].id === id) {
				return S.rooms[i];
			}
		}
		return null;
	};
	var slugIcon = function (r) {
		return ICON[r.slug] || (r.grp === 'snooker' ? '🎱' : r.grp === 'trains' ? '🚂' : r.grp === 'planes' ? '✈️' : '💬');
	};

	var renderBadge = function () {
		var n = 0, mns = 0;
		S.rooms.forEach(function (r) {
			if (r.id !== (S.open ? S.room : -1)) {
				n += r.unread;
				mns += r.mn || 0;
			}
		});
		badge.textContent = (mns ? '@' : '') + (n > 99 ? '99+' : String(n));
		badge.classList.toggle('on', n > 0);
		var ssb = APP && root.querySelector('.myc-ssb');
		if (ssb) {
			ssb.textContent = n || mns ? (mns ? '@ ' : '') + (n > 99 ? '99+' : n || '') : '';
			ssb.classList.toggle('on', !!(n || mns));
		}
		if (APP) {
			document.title = (n ? '(' + n + ') ' : '') + (mns ? '@ ' : '') + 'Chat Hedlajner';
		}
	};
	var renderOnline = function () {
		// 1.0.77: zoznam online je z webu (všetci, čo majú chat otvorený – aj bez živého spojenia, neviditeľní skrytí);
		// živé spojenie (presence) ho len rýchlo obnoví, keď niekto príde alebo odíde
		S.online = (S.onlineWeb || []).slice();
		var gon = S.gon || [];
		var n = S.online.length + gon.length;
		onlineEl.textContent = n ? n + ' online' : '';
		onlineEl.title = 'Kto je online' + (gon.length ? ' (' + S.online.length + ' prihlásených, ' + gon.length + ' hostí)' : '');
		if (APP) {
			root.querySelector('.myc-online2').textContent = n ? n + ' online' : '';
		}
		// 1.0.65: okienko „Kto je online“ – prihlásení s fotkou a miestnosťou, pod nimi hostia
		whoEl.innerHTML = '';
		var hd = el('div', 'myc-who-h', '🟢 Kto je online (' + n + ')');
		whoEl.appendChild(hd);
		var row = function (av, name, sub, cls) {
			var r = el('div', 'myc-who-r' + (cls ? ' ' + cls : ''));
			r.appendChild(av);
			var t = el('span', 'myc-who-t');
			t.appendChild(el('b', '', name));
			if (sub) {
				t.appendChild(el('small', '', sub));
			}
			r.appendChild(t);
			return r;
		};
		var rn = function (id) {
			var r = roomById(id);
			return r ? (r.icon ? r.icon + ' ' : '') + r.name : '';
		};
		if (S.online.length) {
			whoEl.appendChild(el('div', 'myc-who-g', 'Prihlásení · ' + S.online.length));
			S.online.forEach(function (o) {
				var x = row(avatarEl({ name: o.name, av: o.av || '' }, 'myc-av'), o.name + (S.me && o.id === S.me.id ? ' (ja)' : ''), rn(o.room));
				whoEl.appendChild(x);
			});
		}
		if (gon.length) {
			whoEl.appendChild(el('div', 'myc-who-g', 'Hostia · ' + gon.length));
			gon.forEach(function (g) {
				whoEl.appendChild(row(el('span', 'myc-av myc-who-gav', '👤'), g.nick ? g.nick + ' (hosť)' : 'Hosť bez prezývky', rn(g.room) || 'číta chat', 'guest'));
			});
		}
		if (!n) {
			whoEl.appendChild(el('div', 'myc-who-e', 'Nikto ďalší nie je online.'));
		}
	};
	// okienko sa zavrie klikom mimo neho alebo klávesom Esc
	document.addEventListener('pointerdown', function (e) {
		if (whoEl.classList.contains('on') && !whoEl.contains(e.target) && !e.target.closest('[data-a="who"]')) {
			whoEl.classList.remove('on');
		}
	}, true);
	document.addEventListener('keydown', function (e) {
		if (e.key === 'Escape' && whoEl.classList.contains('on')) {
			whoEl.classList.remove('on');
		}
	});
	// položka Vysielačka v zozname (medzi Všeobecné a Správy)
	var wtDone = false;
	var wtEntry = function () {
		if (wtDone || !C.lkJs) {
			return;
		}
		wtDone = true;
		body.appendChild(el('div', 'myc-grp', 'Vysielačka'));
		var b = el('button', 'myc-room' + (WT.wtOpen ? ' on' : ''));
		b.type = 'button';
		var i = el('i', '', '📻');
		var sp = el('span');
		var bb = el('b', '', 'Vysielačka');
		var n = 0;
		var wt = (S.voice && S.voice.wt) || {};
		Object.keys(wt).forEach(function (k) {
			n += +wt[k] || 0;
		});
		var sm = el('small', n || WT.on ? 'myc-vlive' : '', WT.on ? '📡 Zapnutá · kanál ' + WT.ch + (n ? ' · ' + n + ' na príjme' : '') : n ? '📡 ' + n + ' na príjme · ' + (C.user ? '10 kanálov' : 'kanály 1–4') : C.user ? '10 kanálov · PTT · šetrí prenos' : 'kanály 1–4 · PTT · 5–10 po prihlásení');
		sp.appendChild(bb);
		sp.appendChild(sm);
		b.appendChild(i);
		b.appendChild(sp);
		b.addEventListener('click', function () {
			WT.open();
		});
		body.appendChild(b);
	};
	var renderRooms = function () {
		wtDone = false;
		var box = body;
		if (APP) {
			box = listBox;
		} else {
			headTitle.textContent = 'Chat';
			backBtn.style.visibility = 'hidden';
			backBtn.style.display = 'none'; // 1.0.36: v zozname miestností miesto pre nápis Chat
		}
		syncTabs(box);
		if (S.tab === 'contacts') {
			renderContacts(box);
			if (!APP) {
				foot.innerHTML = '';
			}
			return;
		}
		var keep = box.scrollTop;
		box.innerHTML = '';
		if (!APP) {
			box.appendChild(tabBar());
		}
		var body0 = body;
		body = box;
		var groups = {};
		var favIds = ((S.me && S.me.prefs && S.me.prefs.favs) || []).map(Number);
		S.rooms.forEach(function (r) {
			if (r.hid) {
				return; // odmietnutá žiadosť o správu
			}
			var g = r.kind === 'dm' && r.spam ? 'spam' : r.kind === 'dm' && r.req ? 'req' : r.grp;
			if (r.kind === 'room' && favIds.indexOf(r.id) >= 0) {
				g = 'fav'; // obľúbené miestnosti zo sprievodcu navrchu (0.83.0)
			}
			(groups[g] = groups[g] || []).push(r);
		});
		if (S.me && !S.me.guest) {
			groups.channel = groups.channel || [];
			groups.dm = groups.dm || [];
		}
		GORDER.concat(Object.keys(groups).filter(function (g) {
			return GORDER.indexOf(g) < 0;
		})).forEach(function (g) {
			if (g === 'society' || (g === 'club' && groups[g])) {
				wtEntry(); // vysielačka ostáva pod Všeobecnými, nad prvou ďalšou skupinou (vykreslí sa len raz)
			}
			if (!groups[g]) {
				return;
			}
			var gh = el('div', 'myc-grp', GRP[g] || g);
			if (g === 'channel' && S.me && !S.me.guest) {
				var tools = el('span', 'myc-gtools');
				var disc = el('button', '', 'Objaviť');
				disc.type = 'button';
				disc.title = 'Verejné kanály, do ktorých sa môžeš pridať';
				disc.addEventListener('click', openDiscover);
				var mnB = el('button', '', '@ Zmienky');
				mnB.type = 'button';
				mnB.title = 'Správy, v ktorých ťa niekto spomenul @menom';
				mnB.addEventListener('click', openMentions);
				tools.appendChild(mnB);
				tools.appendChild(disc);
				if (S.canCreate) {
					var nw = el('button', '', '+ Nový');
					nw.type = 'button';
					nw.title = 'Založiť nový kanál';
					nw.addEventListener('click', function () {
						openChannelForm(null);
					});
					tools.appendChild(nw);
				}
				gh.appendChild(tools);
			}
			if (g === 'general') {
				// upozornenie: tenký žltý pásik pri nadpise, celý text v popupe
				var pn = el('span', 'myc-pubtag', '! vidia aj neprihlásení');
				pn.tabIndex = 0;
				pn.setAttribute('role', 'note');
				tip(pn, 'Správy vo Všeobecných vidia aj neprihlásení. Ostatné miestnosti a kanály sú len pre prihlásených.', true);
				pn.addEventListener('focus', function () {
					tipShow(pn, 'Správy vo Všeobecných vidia aj neprihlásení. Ostatné miestnosti a kanály sú len pre prihlásených.', true);
				});
				gh.appendChild(pn);
			}
			if (g === 'club') {
				// 0.98.0: skupiny len pre prihlásených (hosť ich nevidí)
				var lk = el('span', 'myc-pubtag myc-lktag', '🔒 len pre prihlásených');
				lk.title = 'Túto miestnosť vidia a píšu do nej len prihlásení – hostia nie.';
				gh.appendChild(lk);
			}
			body.appendChild(gh);
			if (g === 'channel' && !groups[g].length) {
				body.appendChild(el('div', 'myc-gempty', 'Zatiaľ nie si v žiadnom kanáli. Klikni Objaviť.'));
			}
			if (g === 'dm' && !groups[g].length) {
				body.appendChild(el('div', 'myc-gempty', 'Súkromné správy: klikni na meno alebo fotku človeka v chate a daj Napísať súkromne.'));
			}
			groups[g].forEach(function (r) {
				var b = el('button', 'myc-room' + (r.muted ? ' muted' : ''));
				b.type = 'button';
				b.dataset.rid = r.id;
				var i;
				if (r.kind === 'dm' && r.other) {
					i = avatarEl(r.other, 'myc-av myc-rav');
				} else {
					i = el('i');
					i.textContent = r.kind === 'channel' ? r.icon || '#' : slugIcon(r);
				}
				var sp = el('span');
				var bb = el('b');
				bb.textContent = r.name;
				var sm = el('small');
				var flags = (r.vis === 'private' && r.kind === 'channel' ? '🔒 ' : '') + (r.e2ee ? '🔐 ' : '') + (r.secret ? '⏳ ' : '') + (r.ro ? '📢 ' : '');
				sm.textContent = r.kind === 'dm' ? (r.blocked ? 'blokované' : r.spam ? 'možný spam' + (r.spamWhy ? ' · ' + r.spamWhy : '') : r.req ? 'chce ti napísať · prijmi alebo odmietni' : 'súkromný rozhovor') + (r.e2ee ? ' · 🔐 šifrovaný' : '') + (r.secret ? ' · ⏳ tajná' : '') : flags + (r.descr || '') + (r.kind === 'room' && r.count ? ' · ' + r.count + ' správ za 24 h' : '');
				sp.appendChild(bb);
				sp.appendChild(sm);
				tip(b, sm.textContent);
				b.addEventListener('focus', function () {
					tipShow(b, sm.textContent);
				});
				b.appendChild(i);
				b.appendChild(sp);
				if (r.onair !== undefined) {
					// miestnosť LIVE (0.89.0): zapnutá = červený blikajúci názov, vypnutá vidí len správca
					b.classList.add('myc-onair', r.onair ? 'is-on' : 'is-off');
					if (!r.onair) {
						sm.textContent = '⏹ vypnuté – vidíš len ty (správca) · ' + sm.textContent;
					}
				}
				var drf = r.id !== S.room && !r.e2ee ? Draft.get(r.id) : '';
				if (drf) {
					var dfb = el('span', 'myc-draftb', '✏️');
					dfb.title = 'Rozpísaná správa';
					b.classList.add('has-draft');
					b.appendChild(dfb);
					sm.textContent = 'Rozpísané: ' + drf.replace(/\s+/g, ' ').slice(0, 80);
					sm.classList.add('myc-drafts');
				}
				if (r.kind !== 'dm' && S.me && !S.me.guest && bellOn(r.id)) {
					var bl = el('span', 'myc-rbell', '🔔');
					bl.title = 'Upozornenia z tejto miestnosti sú zapnuté';
					b.classList.add('has-bell');
					b.appendChild(bl);
				}
				if (r.mn) {
					var me2 = el('em', 'myc-mnb');
					me2.textContent = '@' + (r.mn > 1 ? r.mn : '');
					me2.title = r.mn > 1 ? 'Spomenuli ťa ' + r.mn + '-krát' : 'Spomenuli ťa';
					b.appendChild(me2);
				}
				if (r.unread) {
					var em = el('em');
					em.textContent = r.unread > 99 ? '99+' : r.unread;
					b.appendChild(em);
				}
				if (APP && r.id === S.room && !WT.wtOpen) {
					b.classList.add('on');
				}
				b.addEventListener('click', function (e) {
					if (APP && (e.ctrlKey || e.metaKey)) {
						e.preventDefault();
						Panes.open(r.id); // Ctrl+klik: do stĺpca vedľa
						return;
					}
					openRoom(r.id);
				});
				if (APP) {
					b.addEventListener('auxclick', function (e) {
						if (e.button === 1) {
							e.preventDefault();
							Panes.open(r.id); // stredné tlačidlo: do stĺpca vedľa
						}
					});
					b.addEventListener('mousedown', function (e) {
						if (e.button === 1) {
							e.preventDefault(); // bez automatického rolovania
						}
					});
				}
				body.appendChild(b);
				// hlasové podmiestnosti: pri otvorenej miestnosti a tam, kde je niekto v hovore
				if (S.me && !S.me.guest && C.lkJs) {
					(r.voices || []).forEach(function (v) {
						var vp = (S.voice && S.voice[r.id] && S.voice[r.id][v.k]) || [];
						var mine = Call.room && Call.rid === r.id && Call.vk === v.k;
						if (r.id !== S.room && !vp.length && !mine) {
							return;
						}
						var vb = el('button', 'myc-vsub' + (mine ? ' on' : '') + (vp.length ? ' live' : ''));
						vb.type = 'button';
						var vt = el('span', 'vn');
						vt.textContent = '🔊 ' + v.n;
						vb.appendChild(vt);
						if (vp.length) {
							var vw = el('small');
							vw.textContent = vp.length + ' v hovore · ' + vp.map(function (x) {
								return x.name;
							}).join(', ');
							vb.appendChild(vw);
						}
						vb.title = mine ? 'Si v tomto hovore (klik: odísť)' : 'Pripojiť sa do hovoru ' + v.n;
						vb.addEventListener('click', function () {
							if (mine) {
								Call.leave();
								return;
							}
							if (S.room !== r.id) {
								openRoom(r.id);
							}
							Call.join(r.id, v.k);
						});
						body.appendChild(vb);
					});
				}
			});
		});
		if (!S.rooms.length) {
			body.appendChild(el('div', 'myc-empty', 'Načítavam…'));
		}
		if (!C.user) {
			body.appendChild(el('div', 'myc-lock', '🔑 Po prihlásení uvidíš aj ďalšie miestnosti (Správy, Spoločnosť…) a kanály a na vysielačke kanály 5 až 10.'));
		}
		body.appendChild(el('div', 'myc-lock', '🔒 Správy sú na serveri uložené zašifrované. Samy sa mažú len v kanáloch a rozhovoroch s tajnou komunikáciou (⏳). Inde sa nemažú, ani šifrované; mazanie svojich správ si zapneš tlačidlom ⏳ pri písaní.'));
		body = body0;
		if (APP) {
			box.scrollTop = keep;
			return;
		}
		foot.innerHTML = '';
		if (!S.me) {
			foot.innerHTML = '<div class="myc-guest">' + (C.guests ? 'Píš ako hosť s prezývkou, alebo sa' : 'Čítať môže každý, písať prihlásení.') + '<a class="myc-btn" href="' + C.login + '">Prihlásiť sa</a></div>';
		}
	};
	// záložky Miestnosti (predtým Kanály) a Kontakty (v aplikácii v hlavičke Moje chaty, v bubline nad zoznamom)
	S.tab = store.get('tab') === 'contacts' ? 'contacts' : 'channels';
	var setTab = function (t) {
		S.tab = t;
		store.set('tab', t);
		var box = APP ? listBox : body;
		box.innerHTML = '';
		renderRooms();
	};
	var tabBar = function () {
		var w = el('div', 'myc-tabs myc-tabs-in');
		[['channels', 'Miestnosti'], ['contacts', 'Kontakty']].forEach(function (o) {
			var b = el('button', o[0] === S.tab ? 'on' : '', o[1]);
			b.type = 'button';
			b.addEventListener('click', function () {
				setTab(o[0]);
			});
			w.appendChild(b);
		});
		return w;
	};
	var syncTabs = function () {
		if (APP) {
			root.querySelectorAll('.myc-side [data-tab]').forEach(function (b) {
				b.classList.toggle('on', b.dataset.tab === S.tab);
			});
		}
	};
	// Kontakty: moji priatelia, kto je online, hľadanie používateľov (pridať priateľa)
	var contactRow = function (c, extra) {
		var r = el('button', 'myc-room myc-contact');
		r.type = 'button';
		r.appendChild(avatarEl({ name: c.name, av: c.av, st: c.on ? c.st || 'online' : '' }, 'myc-av myc-rav' + (c.on ? ' is-on' : '')));
		var sp = el('span');
		var bb = el('b');
		bb.textContent = c.name;
		sp.appendChild(bb);
		var sm = el('small');
		var rm = c.room ? roomById(c.room) : null;
		sm.textContent = (c.on ? 'online' : 'offline') + (rm ? ' · ' + rm.name : '') + (c.sx ? ' · „' + c.sx + '“' : '');
		sp.appendChild(sm);
		r.appendChild(sp);
		if (extra) {
			r.appendChild(extra);
		}
		r.addEventListener('click', function (e) {
			if (e.target.closest('.myc-mini')) {
				return;
			}
			openProfile(c.id);
		});
		return r;
	};
	var renderContacts = function (box) {
		var wrap = box.querySelector('.myc-contacts');
		if (!wrap) {
			box.innerHTML = '';
			if (!APP) {
				box.appendChild(tabBar());
			}
			wrap = el('div', 'myc-contacts');
			if (S.me && !S.me.guest) {
				var sr = el('div', 'myc-search');
				var inp = el('input', 'myc-in');
				inp.type = 'search';
				inp.placeholder = 'Nájsť používateľa a pridať priateľa…';
				var res = el('div', 'myc-sres');
				var tmr = 0;
				inp.addEventListener('input', function () {
					clearTimeout(tmr);
					var q = inp.value.trim();
					if (q.length < 2) {
						res.innerHTML = '';
						return;
					}
					tmr = setTimeout(function () {
						api('users?q=' + encodeURIComponent(q)).then(function (d) {
							res.innerHTML = '';
							if (!d.users.length) {
								res.appendChild(el('div', 'myc-gempty', 'Nikoho takého som nenašiel.'));
							}
							d.users.forEach(function (u) {
								var fb = el('button', 'myc-mini' + (u.friend ? ' on' : ''), u.friend ? '✓ priateľ' : '+ priateľ');
								fb.type = 'button';
								fb.addEventListener('click', function () {
									api('friend', { method: 'POST', body: { user: u.id, on: !u.friend } }).then(function (r) {
										u.friend = r.friend;
										fb.textContent = r.friend ? '✓ priateľ' : '+ priateľ';
										fb.classList.toggle('on', r.friend);
										toast(r.friend ? u.name + ' je medzi tvojimi priateľmi.' : u.name + ' už nie je medzi priateľmi.');
										poll(true);
									}, function (e) {
										toast(e.message);
									});
								});
								res.appendChild(contactRow(u, fb));
							});
						});
					}, 300);
				});
				sr.appendChild(inp);
				sr.appendChild(res);
				wrap.appendChild(sr);
			}
			wrap.appendChild(el('div', 'myc-clists'));
			box.appendChild(wrap);
		}
		var lists = wrap.querySelector('.myc-clists');
		lists.innerHTML = '';
		var meId = S.me ? String(S.me.id) : '';
		var fr = S.friends || [];
		var frIds = {};
		fr.forEach(function (f) {
			frIds[f.id] = 1;
		});
		var onl = {};
		(S.online || []).forEach(function (o) {
			onl[o.id] = o;
		});
		if (S.me && !S.me.guest) {
			lists.appendChild(el('div', 'myc-grp', 'Priatelia (' + fr.length + ')'));
			if (!fr.length) {
				lists.appendChild(el('div', 'myc-gempty', 'Zatiaľ nemáš priateľov. Nájdi používateľa hore alebo klikni na meno v chate a daj Pridať medzi priateľov.'));
			}
			fr.slice().sort(function (a, b) {
				return (b.on ? 1 : 0) - (a.on ? 1 : 0) || a.name.localeCompare(b.name, 'sk');
			}).forEach(function (f) {
				var o = onl[f.id];
				lists.appendChild(contactRow({ id: f.id, name: f.name, av: f.av, st: f.st, sx: f.sx, on: f.on || !!o, room: o && o.room }));
			});
		}
		var others = (S.online || []).filter(function (o) {
			return String(o.id) !== meId && !frIds[o.id];
		});
		lists.appendChild(el('div', 'myc-grp', 'Online (' + others.length + ')'));
		if (!others.length) {
			lists.appendChild(el('div', 'myc-gempty', 'Okrem ' + (fr.length ? 'priateľov ' : '') + 'teraz nikto iný nie je online.'));
		}
		others.forEach(function (o) {
			lists.appendChild(contactRow({ id: o.id, name: o.name, av: o.av, st: o.st, sx: o.sx, on: true, room: o.room }));
		});
		if (!S.me || S.me.guest) {
			lists.appendChild(el('div', 'myc-gempty', 'Priateľov si môžu pridávať prihlásení.'));
		}
	};
	var msgList = null;
	// zablokovaní (Nastavenia → Zablokovaní, profil → Blokovať): ich správy v kanáloch sú skryté
	var isBlk = function (uid) {
		return !!(S.me && S.me.blocks && S.me.blocks.indexOf(+uid) >= 0);
	};
	// ignorovaní: správy v miestnostiach a kanáloch skryté, súkromne písať môžu (potichu)
	var isIgn = function (uid) {
		return !!(S.me && S.me.ignores && S.me.ignores.indexOf(+uid) >= 0);
	};
	// skryť obrázky (Súkromie): všetky, alebo od ľudí, ktorí nie sú moji priatelia; klik ich ukáže
	var hideImg = function (m) {
		var h = myPrefs().img_hide || 'off';
		if (h === 'off' || m.mine) {
			return false;
		}
		if (h === 'all') {
			return true;
		}
		return !(S.friends || []).some(function (f) {
			return f.id === m.user.id;
		});
	};
	var redrawBlk = function () {
		if (!msgList) {
			return;
		}
		msgList.querySelectorAll('.myc-m').forEach(function (n) {
			if (n._m && n._m.user && !n._m.mine) {
				var nr = msgNode(n._m, null);
				nr.classList.toggle('cont', n.classList.contains('cont'));
				n.replaceWith(nr);
			}
		});
	};
	// podpis správy: úprava + smajlíky na nej (zmena = prekresliť)
	var edSig = function (m) {
		return (m.edited || 0) + '|' + (m.th || 0) + '|' + (m.poll ? (m.poll.closed ? 'x' : '') + m.poll.opts.map(function (o) {
			return o.n + (o.mine ? '*' : '');
		}).join('.') : '') + '|' + (m.rx || []).map(function (r) {
			return r.e + r.n + (r.mine ? '*' : '');
		}).join(',');
	};
	// smajlík na správu (znova klik = zrušiť)
	var reactMsg = function (m, e) {
		api('messages/' + m.id + '/react', { method: 'POST', body: { e: e } }).then(function (nm) {
			var n = msgList && msgList.querySelector('[data-id="' + m.id + '"]');
			if (n && nm && nm.id) {
				var nr = msgNode(nm, null);
				nr.classList.toggle('cont', n.classList.contains('cont'));
				n.replaceWith(nr);
			}
		}, function (er) {
			toast(er.message);
		});
	};
	// anketa v správe: možnosti s pruhmi a počtami; klik hlasuje (znova klik zruší), pri viacerých odpovediach sa zaškrtávajú
	// ankety (0.85.0): 8 štýlov, výsledok až po hlasovaní (server dovtedy počty neposiela)
	var POLL_STYLES = [['bars', 'Hedlajner pruhy'], ['donut', 'Šiška'], ['tiles', 'Dlaždice'], ['columns', 'Stĺpce'], ['rank', 'Rebríček'], ['neon', 'Neón'], ['dots', 'Bodky'], ['bubbles', 'Bubliny']];
	var POLL_COL = {
		donut: ['#ef4444', '#3b82f6', '#f59e0b', '#14b8a6', '#a855f7', '#22c55e', '#ec4899', '#eab308', '#06b6d4', '#f97316'],
		tiles: ['#dc2626', '#2563eb', '#d97706', '#0d9488', '#7c3aed', '#16a34a', '#db2777', '#ca8a04', '#0891b2', '#ea580c'],
		neon: ['#f43f5e', '#22d3ee', '#facc15', '#a855f7', '#4ade80', '#fb923c', '#f472b6', '#60a5fa', '#2dd4bf', '#e879f9'],
		dots: ['#b91c1c', '#1d4ed8', '#d97706', '#0f766e', '#7e22ce', '#15803d', '#be185d', '#a16207', '#0e7490', '#c2410c'],
		bubbles: ['#e11d48', '#7c3aed', '#ea580c', '#0891b2', '#16a34a', '#db2777', '#ca8a04', '#2563eb', '#0d9488', '#c026d3'],
	};
	var pollCard = function (m, row) {
		var p = m.poll;
		var sty = POLL_STYLES.some(function (x) {
			return x[0] === p.style;
		}) ? p.style : 'bars';
		var cols = POLL_COL[sty] || POLL_COL.donut;
		var w = el('div', 'myc-poll ps-' + sty + (p.closed ? ' closed' : ''));
		var mineAny = p.opts.some(function (o) {
			return o.mine;
		});
		var canVote = S.me && !S.me.guest && !p.closed;
		var showRes = !p.hidden && (mineAny || p.closed);
		var tot = 0, max = 0;
		p.opts.forEach(function (o) {
			tot += o.n;
			max = Math.max(max, o.n);
		});
		var pct = function (o) {
			return tot ? Math.round(o.n / tot * 100) : 0;
		};
		var who = function (o) {
			return o.who && o.who.length ? o.who.join(', ') + (o.n > o.who.length ? ' a ďalší' : '') : '';
		};
		var LET = 'ABCDEFGHIJ';
		var redraw = function (nm) {
			var nr = msgNode(nm, null);
			nr.classList.toggle('cont', row.classList.contains('cont'));
			row.replaceWith(nr);
		};
		var vote = function (sel) {
			w.classList.add('busy');
			api('polls/' + m.id + '/vote', { method: 'POST', body: { opts: sel } }).then(redraw, function (e) {
				w.classList.remove('busy');
				toast(e.message);
			});
		};
		// hlavička
		var hd = el('div', 'phd');
		var tag = el('span', 'ptag');
		tag.textContent = { bars: 'ANKETA', donut: 'Anketa', tiles: 'Kvíz', columns: 'ANKETA', rank: 'Anketa – rebríček', neon: 'LIVE ANKETA', dots: 'HEDLAJNER · ANKETA', bubbles: 'Anketa' }[sty];
		hd.appendChild(tag);
		if (p.closed) {
			hd.appendChild(el('span', 'pst', 'Ukončená'));
		} else if (p.closes) {
			var cs = el('span', 'pst');
			cs.textContent = 'do ' + new Date(p.closes * 1000).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
			hd.appendChild(cs);
		}
		w.appendChild(hd);
		var q = el('div', 'pq');
		q.textContent = p.q;
		w.appendChild(q);
		var body = el('div', 'pbody');
		w.appendChild(body);
		// --- hlasovanie (výsledok ešte nevidno)
		var drawVote = function (pre) {
			body.innerHTML = '';
			var sel = (pre || []).slice();
			var list = el('div', sty === 'tiles' ? 'ptiles' : 'popts');
			var multiGo = null;
			p.opts.forEach(function (o, i) {
				var b = el('button', sty === 'tiles' ? 'ptile' : 'po');
				b.type = 'button';
				if (sty === 'tiles') {
					b.style.background = cols[i % cols.length];
					var l = el('span', 'pl');
					l.textContent = LET[i];
					b.appendChild(l);
				} else {
					var mk = el('span', 'pm');
					if (sty === 'columns') {
						mk.textContent = LET[i];
					} else if (sty === 'donut' || sty === 'neon' || sty === 'dots' || sty === 'bubbles') {
						mk.style.background = cols[i % cols.length];
						if (sty === 'neon') {
							b.style.borderColor = cols[i % cols.length];
						}
					}
					b.appendChild(mk);
				}
				var t = el('span', 'pt');
				t.textContent = o.t;
				b.appendChild(t);
				b.classList.toggle('sel', sel.indexOf(i) >= 0);
				if (canVote) {
					b.addEventListener('click', function (ev) {
						ev.stopPropagation();
						if (!p.multi) {
							vote([i]);
							return;
						}
						var k = sel.indexOf(i);
						if (k >= 0) {
							sel.splice(k, 1);
						} else {
							sel.push(i);
						}
						b.classList.toggle('sel', sel.indexOf(i) >= 0);
						multiGo.disabled = !sel.length;
					});
				} else {
					b.disabled = true;
				}
				list.appendChild(b);
			});
			body.appendChild(list);
			if (canVote && p.multi) {
				multiGo = el('button', 'pgo', 'Hlasovať');
				multiGo.type = 'button';
				multiGo.disabled = !sel.length;
				multiGo.addEventListener('click', function (ev) {
					ev.stopPropagation();
					vote(sel);
				});
				body.appendChild(multiGo);
			}
			var hint = el('div', 'phint');
			hint.textContent = !S.me || S.me.guest ? 'Hlasovať a vidieť výsledok môžu prihlásení.' : p.multi ? 'Vyber jednu alebo viac možností. Výsledok uvidíš po hlasovaní.' : 'Výsledok uvidíš po hlasovaní.';
			body.appendChild(hint);
		};
		// --- výsledky podľa štýlu
		var legend = function (box, opt) {
			var lg = el('div', 'plg');
			p.opts.forEach(function (o, i) {
				var r = el('div', 'li' + (o.mine ? ' mine' : ''));
				if (who(o)) {
					r.title = who(o);
				}
				var d = el('span', 'ld');
				if (opt && opt.letter) {
					d.textContent = LET[i];
					d.classList.add('let');
				} else {
					d.style.background = cols[i % cols.length];
				}
				r.appendChild(d);
				var t = el('span', 'lt');
				t.textContent = o.t + (o.mine ? ' ✓' : '');
				r.appendChild(t);
				if (!opt || !opt.noPct) {
					r.appendChild(el('b', 'lp', (opt && opt.pcts ? opt.pcts[i] : pct(o)) + ' %'));
				}
				lg.appendChild(r);
			});
			box.appendChild(lg);
		};
		var drawRes = function () {
			body.innerHTML = '';
			var r;
			if (sty === 'donut') {
				r = el('div', 'pdn');
				var acc = 0, segs = [];
				p.opts.forEach(function (o, i) {
					var a = acc;
					acc += tot ? o.n / tot * 100 : 0;
					segs.push(cols[i % cols.length] + ' ' + a.toFixed(2) + '% ' + acc.toFixed(2) + '%');
				});
				var ring = el('div', 'ring');
				ring.style.background = tot ? 'conic-gradient(' + segs.join(', ') + ')' : 'var(--myc-line)';
				var hole = el('div', 'hole');
				hole.appendChild(el('b', '', String(p.voters)));
				hole.appendChild(el('small', '', p.voters === 1 ? 'hlas' : 'hlasov'));
				ring.appendChild(hole);
				r.appendChild(ring);
				legend(r);
				body.appendChild(r);
			} else if (sty === 'tiles') {
				r = el('div', 'ptiles res');
				p.opts.forEach(function (o, i) {
					var t = el('div', 'ptile' + (o.mine ? ' mine' : ''));
					if (who(o)) {
						t.title = who(o);
					}
					var lq = el('span', 'liq');
					lq.style.height = pct(o) + '%';
					lq.style.background = cols[i % cols.length];
					t.appendChild(lq);
					var top = el('span', 'tp');
					top.appendChild(el('span', 'pl', LET[i]));
					top.appendChild(el('span', 'pp', pct(o) + '%'));
					t.appendChild(top);
					var tt = el('span', 'pt');
					tt.textContent = o.t;
					t.appendChild(tt);
					r.appendChild(t);
				});
				body.appendChild(r);
			} else if (sty === 'columns') {
				r = el('div', 'pcols');
				p.opts.forEach(function (o, i) {
					var c = el('div', 'pc');
					c.appendChild(el('b', '', pct(o) + '%'));
					var bar = el('div', 'bar' + (o.n && o.n === max ? ' win' : '') + (o.mine ? ' mine' : ''));
					bar.style.height = Math.max(4, max ? Math.round(o.n / max * 120) : 4) + 'px';
					c.appendChild(bar);
					c.appendChild(el('span', 'cl', LET[i]));
					if (who(o)) {
						c.title = who(o);
					}
					r.appendChild(c);
				});
				body.appendChild(r);
				legend(body, { letter: true, noPct: true });
			} else if (sty === 'rank') {
				r = el('div', 'prank');
				var idx = p.opts.map(function (o, i) {
					return i;
				}).sort(function (a, b) {
					return p.opts[b].n - p.opts[a].n;
				});
				idx.forEach(function (i, k) {
					var o = p.opts[i];
					var rw = el('div', 'rr r' + Math.min(k + 1, 4) + (o.mine ? ' mine' : ''));
					rw.style.animationDelay = (k * 0.1) + 's';
					if (who(o)) {
						rw.title = who(o);
					}
					rw.appendChild(el('span', 'rn', String(k + 1)));
					var mid = el('div', 'rm');
					var t = el('span', 'pt');
					t.textContent = o.t + (o.mine ? ' ✓' : '');
					mid.appendChild(t);
					var tr = el('div', 'tr');
					var f = el('div', 'tf');
					f.style.width = pct(o) + '%';
					tr.appendChild(f);
					mid.appendChild(tr);
					rw.appendChild(mid);
					rw.appendChild(el('b', 'rp', pct(o) + '%'));
					r.appendChild(rw);
				});
				body.appendChild(r);
			} else if (sty === 'neon') {
				r = el('div', 'pneon');
				p.opts.forEach(function (o, i) {
					var sg = el('div', 'sg');
					sg.style.width = pct(o) + '%';
					sg.style.background = cols[i % cols.length];
					r.appendChild(sg);
				});
				body.appendChild(r);
				var g = el('div', 'pngrid');
				p.opts.forEach(function (o, i) {
					var c = el('div', 'nb' + (o.mine ? ' mine' : ''));
					c.style.setProperty('--c', cols[i % cols.length]);
					if (who(o)) {
						c.title = who(o);
					}
					c.appendChild(el('b', '', pct(o) + '%'));
					var t = el('span');
					t.textContent = o.t + (o.mine ? ' ✓' : '');
					c.appendChild(t);
					g.appendChild(c);
				});
				body.appendChild(g);
			} else if (sty === 'dots') {
				var raw = p.opts.map(function (o) {
					return tot ? o.n * 100 / tot : 0;
				});
				var fl = raw.map(Math.floor);
				var left = tot ? 100 - fl.reduce(function (a, b) {
					return a + b;
				}, 0) : 0;
				raw.map(function (x, i) {
					return i;
				}).sort(function (a, b) {
					return (raw[b] - fl[b]) - (raw[a] - fl[a]);
				}).forEach(function (i) {
					if (left > 0) {
						fl[i]++;
						left--;
					}
				});
				r = el('div', 'pdots');
				var nn = 0;
				fl.forEach(function (n, i) {
					for (var k = 0; k < n; k++) {
						var d = el('span');
						d.style.background = cols[i % cols.length];
						d.style.animationDelay = (nn++ * 0.01).toFixed(2) + 's';
						r.appendChild(d);
					}
				});
				for (; nn < 100; nn++) {
					r.appendChild(el('span', 'e'));
				}
				body.appendChild(r);
				body.appendChild(el('div', 'phint', '1 bodka = 1 % hlasov'));
				legend(body, { pcts: fl });
			} else if (sty === 'bubbles') {
				r = el('div', 'pbub');
				p.opts.map(function (o, i) {
					return i;
				}).sort(function (a, b) {
					return p.opts[b].n - p.opts[a].n;
				}).forEach(function (i, k) {
					var o = p.opts[i];
					var sz = Math.round(40 + Math.sqrt(max ? o.n / max : 0) * (p.opts.length > 5 ? 70 : 100));
					var bb = el('div', 'bb' + (o.mine ? ' mine' : ''));
					bb.style.width = bb.style.height = sz + 'px';
					bb.style.background = cols[i % cols.length];
					bb.style.animationDelay = (k * 0.08) + 's';
					var t = el('span', '', pct(o) + '%');
					t.style.fontSize = Math.max(12, Math.round(sz / 4)) + 'px';
					bb.appendChild(t);
					if (who(o)) {
						bb.title = who(o);
					}
					r.appendChild(bb);
				});
				body.appendChild(r);
				legend(body, { noPct: true });
			} else {
				r = el('div', 'pbars');
				p.opts.forEach(function (o) {
					var rw = el('div', 'br' + (o.mine ? ' mine' : '') + (p.closed && o.n && o.n === max ? ' win' : ''));
					if (who(o)) {
						rw.title = who(o);
					}
					var top = el('div', 'bt');
					var t = el('span', 'pt');
					t.textContent = o.t + (o.mine ? ' ✓' : '');
					top.appendChild(t);
					top.appendChild(el('b', '', pct(o) + ' %'));
					rw.appendChild(top);
					var tr = el('div', 'tr');
					var f = el('div', 'tf');
					f.style.width = pct(o) + '%';
					tr.appendChild(f);
					rw.appendChild(tr);
					r.appendChild(rw);
				});
				body.appendChild(r);
			}
		};
		if (showRes) {
			drawRes();
		} else {
			drawVote([]);
		}
		// pätička
		var ft = el('div', 'pf');
		var bits = [p.voters + (p.voters === 1 ? ' hlasujúci' : ' hlasujúcich'), p.multi ? 'viac odpovedí' : 'jedna odpoveď', p.anon ? 'anonymná' : 'mená pri podržaní'];
		ft.appendChild(el('span', '', bits.join(' · ')));
		if (showRes && canVote) {
			var ch = el('button', 'pchg', 'Zmeniť hlas');
			ch.type = 'button';
			ch.addEventListener('click', function (ev) {
				ev.stopPropagation();
				drawVote(p.opts.map(function (o, i) {
					return o.mine ? i : -1;
				}).filter(function (i) {
					return i >= 0;
				}));
				ch.remove();
			});
			ft.appendChild(ch);
		}
		w.appendChild(ft);
		var r0 = roomById(m.room) || {};
		if (!p.closed && S.me && !S.me.guest && (m.mine || S.me.admin || r0.role === 'owner' || r0.role === 'mod')) {
			var cb = el('button', 'pclose', 'Ukončiť anketu');
			cb.type = 'button';
			cb.addEventListener('click', function (ev) {
				ev.stopPropagation();
				if (cb.dataset.sure !== '1') {
					cb.dataset.sure = '1';
					cb.textContent = 'Naozaj ukončiť?';
					return;
				}
				api('polls/' + m.id + '/close', { method: 'POST' }).then(redraw, function (e) {
					toast(e.message);
				});
			});
			ft.appendChild(cb);
		}
		return w;
	};
	// udalosť v správe (0.82.0): názov, kedy, kde, popis; Prídem / Možno / Nie, zoznam, pridať do kalendára
	var eventCard = function (m, row) {
		var e = m.ev;
		var w = el('div', 'myc-ev' + (e.cancel ? ' cancel' : '') + (e.past ? ' past' : ''));
		var hd = el('div', 'eh');
		var cal = el('div', 'ecal');
		var d0 = new Date(e.starts * 1000);
		cal.appendChild(el('small', '', d0.toLocaleDateString('sk-SK', { month: 'short' }).replace('.', '')));
		cal.appendChild(el('b', '', String(d0.getDate())));
		hd.appendChild(cal);
		var tt = el('div', 'et');
		var ti = el('b');
		ti.textContent = e.title;
		tt.appendChild(ti);
		var wh = el('span');
		wh.textContent = '🕒 ' + e.when + (e.cancel ? ' · ❌ zrušená' : e.past ? ' · už bola' : '');
		tt.appendChild(wh);
		if (e.place) {
			var pl = el('span');
			fillText(pl, '📍 ' + e.place);
			tt.appendChild(pl);
		}
		hd.appendChild(tt);
		w.appendChild(hd);
		if (e.descr) {
			var ds = el('div', 'ed');
			fillText(ds, e.descr);
			w.appendChild(ds);
		}
		var canAns = S.me && !S.me.guest && !e.cancel && !e.past;
		var bar = el('div', 'eb');
		[[1, '✅ Prídem', 'yes'], [2, '🤔 Možno', 'maybe'], [3, '❌ Nie', 'no']].forEach(function (o) {
			var b = el('button', 'eo' + (e.mine === o[0] ? ' on' : ''));
			b.type = 'button';
			b.textContent = o[1] + ' · ' + e.n[o[2]];
			if (e.who[o[2]].length) {
				b.title = e.who[o[2]].join(', ') + (e.n[o[2]] > e.who[o[2]].length ? ' a ďalší' : '');
			}
			if (canAns) {
				b.addEventListener('click', function (ev) {
					ev.stopPropagation();
					w.classList.add('busy');
					api('events/' + m.id + '/rsvp', { method: 'POST', body: { ans: e.mine === o[0] ? 0 : o[0] } }).then(function (nm) {
						var nr = msgNode(nm, null);
						nr.classList.toggle('cont', row.classList.contains('cont'));
						row.replaceWith(nr);
					}, function (er) {
						w.classList.remove('busy');
						toast(er.message);
					});
				});
			} else {
				b.disabled = true;
			}
			bar.appendChild(b);
		});
		w.appendChild(bar);
		if (e.n.yes) {
			var wl = el('div', 'ew');
			wl.textContent = 'Prídu: ' + e.who.yes.join(', ') + (e.n.yes > e.who.yes.length ? ' a ďalší' : '') + (e.n.maybe ? ' · možno ' + e.n.maybe : '');
			w.appendChild(wl);
		}
		var ft = el('div', 'ef');
		if (S.me && !S.me.guest && !e.cancel && !e.past && C.nonce) {
			var ics = el('a', 'ecal-l', '📆 Pridať do kalendára');
			ics.href = C.rest + 'events/' + m.id + '/ics?_wpnonce=' + encodeURIComponent(C.nonce);
			ics.setAttribute('download', 'udalost-' + m.id + '.ics');
			ft.appendChild(ics);
			ft.appendChild(el('span', 'eh2', 'Pripomeniem 15 min pred začiatkom tým, čo prídu.'));
		}
		var r0 = roomById(m.room) || {};
		if (!e.cancel && !e.past && S.me && !S.me.guest && (m.mine || S.me.admin || r0.role === 'owner' || r0.role === 'mod')) {
			var cb = el('button', 'pclose', 'Zrušiť udalosť');
			cb.type = 'button';
			cb.addEventListener('click', function (ev) {
				ev.stopPropagation();
				if (cb.dataset.sure !== '1') {
					cb.dataset.sure = '1';
					cb.textContent = 'Naozaj zrušiť?';
					return;
				}
				api('events/' + m.id + '/cancel', { method: 'POST' }).then(function (nm) {
					var nr = msgNode(nm, null);
					nr.classList.toggle('cont', row.classList.contains('cont'));
					row.replaceWith(nr);
				}, function (er) {
					toast(er.message);
				});
			});
			ft.appendChild(cb);
		}
		if (ft.children.length) {
			w.appendChild(ft);
		}
		return w;
	};
	var openEventForm = function (rid) {
		var r0 = roomById(rid);
		openView('📅 Nová udalosť', function (box) {
			box.innerHTML = '';
			box.appendChild(el('p', 'myc-hint', 'Udalosť sa pošle ako správa do: ' + (r0 ? (r0.kind === 'dm' && r0.other ? r0.other.name : r0.name) : '') + '. Ostatní odpovedia Prídem / Možno / Nie a 15 minút pred začiatkom im chat pripomenie.'));
			var lab = function (t) {
				box.appendChild(el('span', 'myc-lbl', t));
			};
			lab('Názov');
			var ti = el('input', 'myc-in');
			ti.maxLength = 160;
			ti.placeholder = 'napr. Spoločné pozeranie zápasu';
			box.appendChild(ti);
			lab('Začiatok');
			var di = el('input', 'myc-in');
			di.type = 'datetime-local';
			var pad = function (n) {
				return (n < 10 ? '0' : '') + n;
			};
			var loc = function (d) {
				return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
			};
			var d1 = new Date(Date.now() + 864e5);
			d1.setHours(20, 0, 0, 0);
			di.value = loc(d1);
			di.min = loc(new Date());
			box.appendChild(di);
			lab('Kde (miesto alebo odkaz, nepovinné)');
			var pi = el('input', 'myc-in');
			pi.maxLength = 300;
			pi.placeholder = 'napr. hlasový kanál Snooker, Bešeňová, alebo odkaz na stream';
			box.appendChild(pi);
			lab('Popis (nepovinné)');
			var de = el('textarea', 'myc-in');
			de.rows = 3;
			de.maxLength = 1000;
			box.appendChild(de);
			var bar = el('div', 'myc-setbar');
			var go = vBtn(bar, '📅 Poslať udalosť', '', function () {
				if (ti.value.trim().length < 2) {
					toast('Napíš názov udalosti.');
					ti.focus();
					return;
				}
				if (!di.value) {
					toast('Zvoľ dátum a čas začiatku.');
					di.focus();
					return;
				}
				go.disabled = true;
				api('events', { method: 'POST', body: { room: rid, title: ti.value.trim(), starts: di.value, place: pi.value.trim(), descr: de.value.trim() } }).then(function () {
					closeSettings();
				}, function (e) {
					go.disabled = false;
					toast(e.message);
				});
			});
			vBtn(bar, 'Zrušiť', 'myc-btn2', closeSettings);
			box.appendChild(bar);
			setTimeout(function () {
				ti.focus();
			}, 100);
		});
	};
	// nová anketa: otázka, 2 až 10 možností, viac odpovedí, anonymná, koniec
	var openPollForm = function (rid) {
		var r0 = roomById(rid);
		openView('📊 Nová anketa', function (box) {
			box.innerHTML = '';
			box.appendChild(el('p', 'myc-hint', 'Anketa sa pošle ako správa do: ' + (r0 ? (r0.kind === 'dm' && r0.other ? r0.other.name : r0.name) : '')));
			var qi = el('input', 'myc-in myc-pq');
			qi.maxLength = 300;
			qi.placeholder = 'Otázka, napr. Kedy si zahráme?';
			box.appendChild(qi);
			var ol = el('div', 'myc-popts');
			box.appendChild(ol);
			var addOpt = function (v) {
				if (ol.children.length >= 10) {
					return;
				}
				var rw = el('div', 'rw');
				var oi = el('input', 'myc-in');
				oi.maxLength = 120;
				oi.value = v || '';
				oi.placeholder = 'Možnosť ' + (ol.children.length + 1);
				var xb = el('button', 'myc-btn myc-btn2', '✕');
				xb.type = 'button';
				xb.title = 'Odstrániť možnosť';
				xb.addEventListener('click', function () {
					if (ol.children.length > 2) {
						rw.remove();
						addB.disabled = false;
					}
				});
				oi.addEventListener('keydown', function (e) {
					if (e.key === 'Enter') {
						e.preventDefault();
						if (rw === ol.lastChild && oi.value.trim()) {
							addOpt('');
						}
						var nx = rw.nextSibling;
						if (nx) {
							nx.querySelector('input').focus();
						}
					}
				});
				rw.appendChild(oi);
				rw.appendChild(xb);
				ol.appendChild(rw);
				addB.disabled = ol.children.length >= 10;
			};
			var addB = el('button', 'myc-btn myc-btn2', '+ Pridať možnosť');
			addB.type = 'button';
			addB.addEventListener('click', function () {
				addOpt('');
				ol.lastChild.querySelector('input').focus();
			});
			addOpt('');
			addOpt('');
			box.appendChild(addB);
			var st = { multi: 0, anon: 0, hours: 0 };
			var c = el('div', 'myc-popt2');
			var mkChips = function (label, list, key) {
				var rw = el('div', 'rw');
				rw.appendChild(el('b', '', label));
				var w = el('div', 'myc-chips');
				list.forEach(function (o) {
					var b = el('button', 'myc-chip' + (st[key] === o[0] ? ' on' : ''), o[1]);
					b.type = 'button';
					b.addEventListener('click', function () {
						st[key] = o[0];
						w.querySelectorAll('.myc-chip').forEach(function (x) {
							x.classList.toggle('on', x === b);
						});
					});
					w.appendChild(b);
				});
				rw.appendChild(w);
				c.appendChild(rw);
			};
			mkChips('Odpovede', [[0, 'Jedna'], [1, 'Viac naraz']], 'multi');
			mkChips('Kto ako hlasoval', [[0, 'Vidno mená'], [1, 'Anonymne']], 'anon');
			mkChips('Koniec', [[0, 'Bez konca'], [1, '1 hodina'], [24, '1 deň'], [72, '3 dni'], [168, '7 dní']], 'hours');
			box.appendChild(c);
			// štýl ankety (0.85.0): 8 vzhľadov s malým náhľadom, posledný zvolený sa pamätá
			st.style = store.get('poll_style') || 'bars';
			var sw = el('div', 'myc-pstyles');
			POLL_STYLES.forEach(function (o) {
				var b = el('button', 'myc-pst ps-' + o[0] + (st.style === o[0] ? ' on' : ''));
				b.type = 'button';
				b.appendChild(el('span', 'pv'));
				var nm = el('span', 'nm');
				nm.textContent = o[1];
				b.appendChild(nm);
				b.addEventListener('click', function () {
					st.style = o[0];
					store.set('poll_style', o[0]);
					sw.querySelectorAll('.myc-pst').forEach(function (x) {
						x.classList.toggle('on', x === b);
					});
				});
				sw.appendChild(b);
			});
			var srw = el('div', 'rw');
			srw.appendChild(el('b', '', 'Štýl ankety'));
			srw.appendChild(sw);
			box.appendChild(srw);
			box.appendChild(el('p', 'myc-hint', 'Výsledok uvidí každý až po svojom hlasovaní (alebo keď anketa skončí).'));
			var bar = el('div', 'myc-setbar');
			var go = vBtn(bar, '📊 Poslať anketu', '', function () {
				var opts = [];
				ol.querySelectorAll('input').forEach(function (i) {
					if (i.value.trim()) {
						opts.push(i.value.trim());
					}
				});
				if (qi.value.trim().length < 2) {
					toast('Napíš otázku.');
					qi.focus();
					return;
				}
				if (opts.length < 2) {
					toast('Anketa potrebuje aspoň 2 možnosti.');
					return;
				}
				go.disabled = true;
				api('polls', { method: 'POST', body: { room: rid, q: qi.value.trim(), opts: opts, multi: st.multi, anon: st.anon, hours: st.hours, style: st.style } }).then(function () {
					closeSettings();
				}, function (e) {
					go.disabled = false;
					toast(e.message);
				});
			});
			vBtn(bar, 'Zrušiť', 'myc-btn2', closeSettings);
			box.appendChild(bar);
			setTimeout(function () {
				qi.focus();
			}, 100);
		});
	};
	// farba mena podľa mena a vlastná farba písma: vo svetlej téme tmavšie (CSS .myc-nh, .myc-uc)
	var nameCol = function (n, name) {
		n.style.setProperty('--nh', hue(name || '?'));
		n.classList.add('myc-nh');
	};
	var userCol = function (n, c) {
		n.style.setProperty('--uc', c);
		n.classList.add('myc-uc');
	};
	// spomína ma správa? (@moje meno v chate)
	var menMe = function (text) {
		return !!(S.me && !S.me.guest && S.me.name && text && text.toLowerCase().indexOf('@' + S.me.name.toLowerCase()) >= 0);
	};
	var msgNode = function (m, prev) {
		var cont = prev && prev.user.id === m.user.id && m.t - prev.t < 300;
		var row = el('div', 'myc-m' + (m.mine ? ' mine' : '') + (cont ? ' cont' : '') + (hideImg(m) ? ' myc-hidimg' : ''));
		if (row.classList.contains('myc-hidimg')) {
			// skrytý obrázok: prvý klik ho len ukáže (zväčšenie až na druhý klik)
			row.addEventListener('click', function (ev) {
				if (row.classList.contains('myc-hidimg') && ev.target.closest('.myc-imga, .myc-pvimg, .myc-vidmsg, .myc-lcard img')) {
					ev.preventDefault();
					ev.stopPropagation();
					row.classList.remove('myc-hidimg');
				}
			}, true);
		}
		row.dataset.id = m.id;
		if (m.t) {
			row.dataset.t = m.t;
			DaySep.mark();
		}
		row.dataset.ed = edSig(m);
		row._m = m;
		var av = avatarEl(m.user, 'myc-av');
		if (!m.user.guest && !m.mine && m.user.id > 0) {
			av.classList.add('myc-click');
			av.title = 'Profil';
			av.addEventListener('click', function () {
				openProfile(m.user.id);
			});
		}
		var bub = el('div', 'myc-bub');
		var n = el('div', 'n');
		n.textContent = m.user.name;
		if (!m.user.guest && !m.mine && m.user.id > 0) {
			n.classList.add('myc-click');
			n.title = 'Profil, napísať súkromne';
			n.addEventListener('click', function () {
				openProfile(m.user.id);
			});
		}
		if (m.user.guest) {
			n.appendChild(el('span', 'myc-gtag', 'hosť'));
		}
		if (m.user.nw) {
			var nb0 = el('span', 'myc-newb', '🌱');
			nb0.title = 'Nováčik – v chate menej ako 7 dní';
			n.appendChild(nb0);
		}
		nameCol(n, m.user.name);
		// citát pôvodnej správy pri odpovedi (klik ukáže pôvodnú)
		var qEl = null;
		if (m.reply) {
			qEl = el('div', 'myc-quote' + (m.reply.gone ? ' gone' : ''));
			var qn = el('b', '', m.reply.gone ? '' : '↩️ ' + m.reply.name);
			if (!m.reply.gone) {
				nameCol(qn, m.reply.name);
			}
			qEl.appendChild(qn);
			var qtx = m.reply.gone ? 'pôvodná správa je zmazaná' : m.reply.text;
			if (!qtx && !m.reply.gone) {
				var orig = msgList && msgList.querySelector('[data-id="' + m.reply.id + '"]');
				qtx = orig && orig.dataset.plain !== undefined ? orig.dataset.plain : '';
			}
			qEl.appendChild(el('span', 'qt', qtx || (m.e2e ? '🔐…' : '')));
			qEl.title = m.reply.gone ? '' : 'Ukázať pôvodnú správu';
			qEl.addEventListener('click', function () {
				if (m.reply.gone) {
					return;
				}
				findMsg(m.reply.id).then(function (o) {
					if (!o) {
						toast('Pôvodnú správu sa nepodarilo nájsť (je veľmi stará alebo zmazaná).');
						return;
					}
					o.scrollIntoView({ block: 'center', behavior: 'smooth' });
					o.classList.remove('flash');
					void o.offsetWidth;
					o.classList.add('flash');
				});
			});
		}
		// zobrazenie správ (0.73.0): predvolené = písmo a farba odosielateľa, vlastné = vždy moje písmo a farba
		var mvf = m.user.f, mvc = m.user.c;
		var mvp = (S.draftP && root.classList.contains('myc-setmode') ? S.draftP : null) || myPrefs();
		if (mvp.mview === 'own' && !m.noView) {
			mvf = mvp.mfont && mvp.mfont !== 'system' ? mvp.mfont : '';
			mvc = mvp.mcolor || '';
		}
		var x = el('div', 'x' + (mvf ? ' myc-f-' + mvf : ''));
		if (mvc) {
			userCol(x, mvc);
		}
		var t = el('span', 't');
		t.textContent = (m.e2e ? '🔐 ' : '') + hhmm(m.t) + (m.edited && !m.del ? ' · upravené' : '');
		t.title = (dayLabel(m.t) === 'Dnes' || dayLabel(m.t) === 'Včera' ? dayLabel(m.t).toLowerCase() + ' ' : dayLabel(m.t) + ' ') + hhmm(m.t) + (m.edited && !m.del ? ' · upravené ' + dayLabel(m.edited).toLowerCase().replace(/^(\d)/, '$1') + ' ' + hhmm(m.edited) : '');
		var fwd0 = !m.e2e && !m.del ? splitFwd(m.text) : { f: null };
		if (fwd0.f) {
			m = Object.assign({}, m, { text: fwd0.t });
			x.appendChild(fwdHead(fwd0.f));
		}
		if (m.del) {
			// zmazaná správa: obsah je preč, ostane len informácia
			row.classList.add('del');
			x.appendChild(el('span', 'myc-deleted', m.del === 2 ? '⏳ Správa sa vymazala po čase' : '🗑 Správa bola vymazaná'));
		} else if (m.e2e) {
			// šifrovaná: otvorí ju len prehliadač s kľúčom člena
			row.classList.add('e2e');
			t.title = 'Šifrovaná správa';
			var ph = el('span', 'myc-dim', 'Otváram šifrovanú správu…');
			x.appendChild(ph);
			var showPl = function (plain) {
				var rq = unwrapReply(plain);
				plain = rq.t;
				row._q = rq.q;
				var ef = splitFwd(plain);
				if (ef.f) {
					plain = ef.t;
					x.insertBefore(fwdHead(ef.f), x.firstChild);
				}
				if (rq.q !== null && qEl) {
					qEl.querySelector('.qt').textContent = rq.q || '…';
				}
				row.dataset.plain = plain;
				if (!m.mine && menMe(plain)) {
					row.classList.add('myc-mme');
				}
				var tmp = document.createDocumentFragment();
				var holder = el('span');
				fillText(holder, plain);
				tmp.appendChild(holder);
				x.insertBefore(tmp, t);
				// 1.0.15: náhľad odkazu aj v šifrovanej miestnosti, ak ho tam zakladateľ/správca zapol (server dostane len adresu)
				var er = roomById(m.room || S.room);
				if (er && er.e2pv) {
					Pv.attach({ id: m.id, text: plain, e2e: true, e2u: true, room: er.id }, x);
				}
			};
			E2E.decrypt(m.text).then(function (plain) {
				ph.remove();
				if (plain === null) {
					// 1.0.20: kľúč môže prísť neskôr od člena, ktorý správu číta – skúsime znova
					var fs = el('span', 'myc-dim', '🔐 Čakám na kľúč od člena miestnosti, ktorý správu vie prečítať… (otvorí sa, keď bude niekto z nich online)');
					x.insertBefore(fs, t);
					E2Er.add(m.id, function (p2) {
						return E2E.decrypt(p2).then(function (pl) {
							if (pl === null || !fs.parentNode) {
								return false;
							}
							fs.remove();
							showPl(pl);
							return true;
						});
					});
					return;
				}
				showPl(plain);
			});
		} else if (m.user.guest) {
			Emo.text(x, m.text); // hosť: len text a smajlíky, odkazy sa neotvárajú
			Emo.big(x, m.text);
		} else if (!m.mine && (isBlk(m.user.id) || (isIgn(m.user.id) && (roomById(S.room) || {}).kind !== 'dm'))) {
			// správa od človeka, ktorého som zablokoval alebo ignorujem: skrytá, dá sa ukázať
			var sb = el('button', 'myc-blkb', isBlk(m.user.id) ? '🚫 Skrytá správa od zablokovaného človeka · Ukázať' : '🙈 Skrytá správa od ignorovaného človeka · Ukázať');
			sb.type = 'button';
			sb.addEventListener('click', function (ev) {
				ev.stopPropagation();
				var hold = el('span');
				fillText(hold, m.text);
				x.replaceChild(hold, sb);
				Pv.attach(m, x);
			});
			x.appendChild(sb);
		} else if (m.poll) {
			x.appendChild(pollCard(m, row)); // anketa
		} else if (m.ev) {
			x.appendChild(eventCard(m, row)); // udalosť (0.82.0)
		} else if (extCard(m, row, x)) {
			// 1.0.54: karta doplnku (window.MYC_EXT[].card)
		} else {
			fillText(x, m.text);
			Emo.big(x, m.text);
			Pv.attach(m, x);
			if (!m.mine && menMe(m.text)) {
				row.classList.add('myc-mme'); // spomenuli ma @meno
			}
			// privítanie nováčika (0.86.0): Zamávať = reakcia 👋, nováčik dostane upozornenie
			// 1.0.17 (Robo 30. 11. 2026): tlačidlo Zamávať zrušené – zamávať sa dá bežnou reakciou 👋
			if (false && m.wl && !m.del) {
				var wv = (m.rx || []).filter(function (r) {
					return r.e === '👋';
				})[0];
				var me0 = S.me && !S.me.guest ? S.me.id : 0;
				var wb = el('button', 'myc-wave' + (wv && wv.mine ? ' on' : ''));
				wb.type = 'button';
				wb.textContent = m.wl === me0 ? '👋 Zamávali ti: ' + (wv ? wv.n : 0) : wv && wv.mine ? '👋 Zamával si' + (wv.n > 1 ? ' · spolu ' + wv.n : '') : '👋 Zamávať' + (wv ? ' · ' + wv.n : '');
				if (me0 && m.wl !== me0) {
					wb.title = wv && wv.mine ? 'Klikni a zrušíš zamávanie' : 'Zamávaj nováčikovi – dostane upozornenie';
					wb.addEventListener('click', function (ev) {
						ev.stopPropagation();
						reactMsg(m, '👋');
					});
				} else {
					wb.disabled = true;
				}
				x.appendChild(wb);
			}
		}
		x.appendChild(t);
		bub.appendChild(n);
		if (qEl) {
			bub.appendChild(qEl);
		}
		bub.appendChild(x);
		if (m.rx && m.rx.length && !m.del) {
			var rxw = el('div', 'myc-rx');
			m.rx.forEach(function (r) {
				var ch = el('button', 'myc-rxc' + (r.mine ? ' mine' : ''));
				ch.type = 'button';
				Emo.text(ch, r.e);
				ch.appendChild(el('span', 'n', String(r.n)));
				ch.title = r.who.join(', ') + (r.n > r.who.length ? ' a ďalší' : '') + (S.me && !S.me.guest ? (r.mine ? ' · klikni a zrušíš' : ' · klikni a pridáš aj ty') : '');
				if (S.me && !S.me.guest) {
					ch.addEventListener('click', function (ev) {
						ev.stopPropagation();
						reactMsg(m, r.e);
					});
				} else {
					ch.disabled = true;
				}
				rxw.appendChild(ch);
			});
			bub.appendChild(rxw);
			bub.classList.add('has-rx');
		}
		if (m.th > 0 && !m.thr && !m._inTh) {
			var thb = el('button', 'myc-thb');
			thb.type = 'button';
			thb.textContent = '🧵 ' + m.th + (m.th === 1 ? ' odpoveď' : m.th < 5 ? ' odpovede' : ' odpovedí') + (m.tht ? ' · posledná ' + (new Date(m.tht * 1000).toDateString() === new Date().toDateString() ? hhmm(m.tht) : new Date(m.tht * 1000).toLocaleDateString('sk-SK')) : '');
			thb.title = 'Otvoriť vlákno';
			thb.addEventListener('click', function (ev) {
				ev.stopPropagation();
				openThread(m.id);
			});
			bub.appendChild(thb);
		}
		if (m.del) {
			row.appendChild(av);
			row.appendChild(bub);
			return row;
		}
		var curR = roomById(m.room);
		// mazanie: vlastnú správu všade; cudziu správca webu, zakladateľ a moderátor kanála, v rozhovore s asistentom aj jeho správy
		var canDel = S.me && !S.me.guest && curR && (m.mine || (curR.kind !== 'room' && (curR.role === 'owner' || curR.role === 'mod')) || (curR.kind === 'dm' && m.bot));
		var delMsg = function () {
			api('messages/' + m.id, { method: 'DELETE' }).then(function (r) {
				if (r && r.message) {
					var nr = msgNode(r.message, null);
					nr.classList.toggle('cont', row.classList.contains('cont'));
					row.replaceWith(nr);
				} else {
					row.remove();
				}
			}, function (e) {
				toast(e.message);
			});
		};
		if (S.me && !S.me.guest && m.mine && canDel) {
			var act0 = el('div', 'act');
			var d0 = el('button', 'myc-del', '✕');
			d0.type = 'button';
			d0.title = 'Zmazať moju správu (ostane „Správa bola vymazaná“)';
			d0.addEventListener('click', delMsg);
			act0.appendChild(d0);
			bub.appendChild(act0);
		}
		if (S.me && !S.me.guest && !m.mine) {
			var act = el('div', 'act');
			var rep = el('button', '', '⚑');
			rep.type = 'button';
			rep.title = 'Nahlásiť správu správcovi';
			rep.addEventListener('click', function () {
				api('report', { method: 'POST', body: { id: m.id, plain: m.e2e ? row.dataset.plain || '' : undefined } }).then(function () {
					toast('Ďakujeme, správa je nahlásená správcovi.');
				}, function (e) {
					toast(e.message);
				});
			});
			act.appendChild(rep);
			if (S.me.admin || canDel) {
				var del = el('button', 'myc-del', '✕');
				del.type = 'button';
				del.title = m.bot && curR && curR.kind === 'dm' ? 'Zmazať správu asistenta' : S.me.admin ? 'Zmazať (správca)' : 'Zmazať (moderátor kanála)';
				del.addEventListener('click', delMsg);
				act.appendChild(del);
			}
			// 0.97.0: zákaz v chate (správca a používatelia od úrovne 4)
			if (S.me.mod && !m.bot && m.user && m.id > 0) {
				var bnb = el('button', 'myc-banb', '🚫');
				bnb.type = 'button';
				bnb.title = 'Zakázať v chate';
				bnb.setAttribute('aria-label', 'Zakázať v chate – ' + m.user.name);
				bnb.addEventListener('click', function (e) {
					e.stopPropagation();
					openBan(m.user.id, m.user.name);
				});
				act.appendChild(bnb);
			}
			bub.appendChild(act);
		}
		// časovač mazania: autor na svojej správe, správca na každej
		if (S.me && !S.me.guest && ((m.mine && !m.lock) || S.me.admin) && m.id > 0) {
			var actT = bub.querySelector('.act');
			if (!actT) {
				actT = el('div', 'act');
				bub.appendChild(actT);
			}
			var tb = el('button', 'myc-tb', '⏳');
			tb.type = 'button';
			tb.title = m.mine ? 'Kedy sa má moja správa zmazať' : 'Kedy sa má správa zmazať (správca)';
			tb.addEventListener('click', function (e) {
				e.stopPropagation();
				ttlMenu(m, bub, row);
			});
			actT.appendChild(tb);
		}
		// odpoveď na správu (tlačidlo ↩️, na telefóne dlhé podržanie); vo vlákne nie
		var noTh = !m.thr && !m._inTh;
		if (S.me && !S.me.guest && m.id > 0 && noTh) {
			var actR = bub.querySelector('.act');
			if (!actR) {
				actR = el('div', 'act');
				bub.appendChild(actR);
			}
			var rb = el('button', 'myc-rpb', '↩️');
			rb.type = 'button';
			rb.title = 'Odpovedať na správu';
			rb.addEventListener('click', function (e) {
				e.stopPropagation();
				if (S.replyRow) {
					S.replyRow(row);
				}
			});
			actR.insertBefore(rb, actR.firstChild);
		}
		// 1.0.4: dlhé podržanie správy na mobile otvorí ponuku akcií (Odpovedať, Reagovať, Kopírovať…)
		var lp = 0, lpX = 0, lpY = 0, lpDone = 0;
		bub.addEventListener('touchstart', function (e) {
			clearTimeout(lp);
			if (e.touches.length > 1 || (e.target.closest && e.target.closest('button, a, input, textarea, .act, .myc-rx'))) {
				return; // tlačidlá a odkazy majú vlastné podržanie
			}
			lpX = e.touches[0].clientX;
			lpY = e.touches[0].clientY;
			lp = setTimeout(function () {
				lpDone = Date.now();
				if (navigator.vibrate) {
					navigator.vibrate(15);
				}
				try {
					var sl = window.getSelection && window.getSelection();
					if (sl && sl.removeAllRanges) {
						sl.removeAllRanges();
					}
				} catch (x) {}
				if (typeof ActSheet !== 'undefined' && ActSheet.isTouch()) {
					ActSheet.open(row);
				} else if (S.replyRow) {
					S.replyRow(row);
				}
			}, 500);
		}, { passive: true });
		bub.addEventListener('touchmove', function (e) {
			if (Math.abs(e.touches[0].clientX - lpX) > 10 || Math.abs(e.touches[0].clientY - lpY) > 10) {
				clearTimeout(lp); // posúvanie nie je podržanie
			}
		}, { passive: true });
		['touchend', 'touchcancel'].forEach(function (ev) {
			bub.addEventListener(ev, function () {
				clearTimeout(lp);
			}, { passive: true });
		});
		// po podržaní neotvárať odkaz, obrázok ani systémovú ponuku
		bub.addEventListener('click', function (e) {
			if (Date.now() - lpDone < 700) {
				e.preventDefault();
				e.stopPropagation();
			}
		}, true);
		bub.addEventListener('contextmenu', function (e) {
			if (Date.now() - lpDone < 1500 || (typeof ActSheet !== 'undefined' && ActSheet.isTouch())) {
				e.preventDefault();
			}
		});
		// 1.0.29: na dotykovom zariadení nezačínať systémové označovanie textu (druhá ponuka prehliadača)
		bub.addEventListener('selectstart', function (e) {
			if (typeof ActSheet !== 'undefined' && ActSheet.isTouch() && !(e.target.closest && e.target.closest('input, textarea, .myc-spoil.open'))) {
				e.preventDefault();
			}
		});
		// smajlík na správu
		if (S.me && !S.me.guest && m.id > 0) {
			var actX = bub.querySelector('.act');
			if (!actX) {
				actX = el('div', 'act');
				bub.appendChild(actX);
			}
			// 👍 Páči sa mi: klik dá like (znova klik zruší), ▾ alebo podržanie otvorí ďalšie smajlíky
			var Q1 = quickRx()[0] || '👍'; // 1.0.0: prvá z mojich rýchlych reakcií
			var lk = (m.rx || []).some(function (r) {
				return r.e === Q1 && r.mine;
			});
			var xw = el('span', 'myc-like' + (lk ? ' on' : ''));
			var xb = el('button', 'myc-rxb', Q1);
			xb.type = 'button';
			xb.title = lk ? 'Zrušiť Páči sa mi' : 'Páči sa mi (podrž pre ďalšie smajlíky)';
			var xm = el('button', 'myc-rxm', '😊');
			xm.type = 'button';
			xm.title = 'Reagovať smajlíkom';
			var more = function () {
				Emo.open(xw, function (v) {
					reactMsg(m, v);
				});
			};
			var hold = 0, held = false;
			xb.addEventListener('pointerdown', function () {
				held = false;
				clearTimeout(hold);
				hold = setTimeout(function () {
					held = true;
					more();
				}, 500);
			});
			['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
				xb.addEventListener(ev, function () {
					clearTimeout(hold);
				});
			});
			xb.addEventListener('click', function (e) {
				e.stopPropagation();
				if (held) {
					held = false;
					return;
				}
				reactMsg(m, Q1);
			});
			xb.addEventListener('contextmenu', function (e) {
				e.preventDefault();
				more();
			});
			xm.addEventListener('click', function (e) {
				e.stopPropagation();
				more();
			});
			xw.appendChild(xb);
			xw.appendChild(xm);
			actX.insertBefore(xw, actX.firstChild);
		}
		// vlákno: debata k správe bokom (nie v súkromnom rozhovore)
		if (S.me && !S.me.guest && m.id > 0 && !m.del && noTh && (roomById(m.room) || {}).kind !== 'dm') {
			var actH = bub.querySelector('.act');
			if (!actH) {
				actH = el('div', 'act');
				bub.appendChild(actH);
			}
			var hb = el('button', '', '🧵');
			hb.type = 'button';
			hb.title = 'Odpovedať vo vlákne (debata bokom)';
			hb.addEventListener('click', function (e) {
				e.stopPropagation();
				openThread(m.id);
			});
			actH.appendChild(hb);
		}
		// preposlať správu do inej miestnosti, kanála alebo rozhovoru
		if (S.me && !S.me.guest && m.id > 0 && !m.del) {
			var actF = bub.querySelector('.act');
			if (!actF) {
				actF = el('div', 'act');
				bub.appendChild(actF);
			}
			var fb = el('button', '', '↪');
			fb.type = 'button';
			fb.title = 'Preposlať správu';
			fb.addEventListener('click', function (e) {
				e.stopPropagation();
				openForward(row._m || m, row);
			});
			actF.appendChild(fb);
		}
		// pripnúť správu (správca webu, moderátori kanála, obaja v rozhovore)
		if (S.me && !S.me.guest && m.id > 0 && !m.del && (roomById(S.room) || {}).canPin) {
			var actP = bub.querySelector('.act');
			if (!actP) {
				actP = el('div', 'act');
				bub.appendChild(actP);
			}
			var pinned = ((S.pinIds || {})[S.room] || []).indexOf(m.id) >= 0;
			var pb = el('button', '', '📌');
			pb.type = 'button';
			pb.title = pinned ? 'Odopnúť správu' : 'Pripnúť správu navrchu';
			pb.addEventListener('click', function (e) {
				e.stopPropagation();
				togglePin(m);
			});
			actP.appendChild(pb);
		}
		// úprava mojej správy (aj šípkou hore v prázdnom poli)
		var thEd = !noTh && S.thEditRow; // vo vlákne: úprava v poli vlákna
		if (S.me && !S.me.guest && m.mine && m.id > 0 && (noTh || thEd) && !m.poll) {
			var actE = bub.querySelector('.act');
			if (!actE) {
				actE = el('div', 'act');
				bub.appendChild(actE);
			}
			var eb = el('button', '', '✏️');
			eb.type = 'button';
			eb.title = 'Upraviť moju správu';
			eb.addEventListener('click', function (e) {
				e.stopPropagation();
				var fn = thEd ? S.thEditRow : S.editRow;
				if (fn) {
					fn(row);
				}
			});
			actE.insertBefore(eb, actE.firstChild);
		}
		// kopírovať správu (0.75.0): text bez mena a času, šifrovaná rozšifrovaná, preposlaná bez hlavičky, anketa s možnosťami
		if (m.id > 0 && !m.del) {
			var actC = bub.querySelector('.act');
			if (!actC) {
				actC = el('div', 'act');
				bub.appendChild(actC);
			}
			var cpb = elH('button', 'myc-cpb', IC_COPY);
			cpb.type = 'button';
			cpb.title = 'Kopírovať správu';
			cpb.setAttribute('aria-label', 'Kopírovať správu');
			cpb.addEventListener('click', function (e) {
				e.stopPropagation();
				var mm = row._m || m;
				var txt;
				if (mm.ev) {
					txt = '📅 ' + mm.ev.title + '\n🕒 ' + mm.ev.when + (mm.ev.place ? '\n📍 ' + mm.ev.place : '') + (mm.ev.descr ? '\n' + mm.ev.descr : '');
				} else if (mm.poll) {
					txt = '📊 ' + mm.poll.q + '\n' + mm.poll.opts.map(function (o) {
						return '• ' + o.t;
					}).join('\n');
				} else if (mm.e2e) {
					txt = row.dataset.plain;
					if (txt === undefined) {
						toast('Správa sa ešte nerozšifrovala.');
						return;
					}
				} else {
					txt = splitFwd(mm.text || '').t;
				}
				copyText(String(txt || '').trim(), 'Správa je skopírovaná.').then(function (ok) {
					if (!ok) {
						return;
					}
					cpb.classList.add('ok');
					cpb.innerHTML = IC_OK;
					setTimeout(function () {
						cpb.classList.remove('ok');
						cpb.innerHTML = IC_COPY;
					}, 1500);
				});
			});
			actC.appendChild(cpb);
			// LIVE (0.90.0): správca dá správu na obraz v OBS (druhý klik ju skryje)
			var rmo = roomById(m.room);
			if (S.me && S.me.admin && rmo && rmo.onair !== undefined && !m.del && !m.e2e) {
				var obb = el('button', 'myc-obsb', '📺');
				obb.type = 'button';
				obb.title = 'Ukázať na obraze (OBS) – druhý klik skryje';
				obb.setAttribute('aria-label', 'Ukázať na obraze v OBS');
				obb.addEventListener('click', function (e) {
					e.stopPropagation();
					api('onair/hl', { method: 'POST', body: { id: m.id } }).then(function (d) {
						toast(d.on ? '📺 Správa je na obraze.' : 'Správa je z obrazu skrytá.');
					}, function (er) {
						toast(er.message);
					});
				});
				actC.appendChild(obb);
			}
		}
		// 0.95.0 (Robo, návrh 3): kompaktná lišta pod správou – 👍 😊 ↩️ a ⋯ menu so zvyškom (s textom)
		var actZ = bub.querySelector('.act');
		if (actZ) {
			compactAct(actZ, row);
		}
		row.appendChild(av);
		row.appendChild(bub);
		setExp(row, m.exp || 0, m.lock);
		row.querySelectorAll('button[title]:not([aria-label])').forEach(function (b) {
			b.setAttribute('aria-label', b.title); // čítačka obrazovky prečíta, čo tlačidlo robí (nielen smajlík)
		});
		row.setAttribute('aria-label', (m.user && m.user.name ? m.user.name : '') + ', ' + hhmm(m.t));
		return row;
	};
	// nahradí zobrazenú správu jej upravenou verziou (ak sa zmenila)
	var replaceMsg = function (m) {
		var n = msgList && msgList.querySelector('[data-id="' + m.id + '"]');
		if (!n || String(n.dataset.ed) === edSig(m)) {
			return;
		}
		var nr = msgNode(m, null);
		nr.classList.toggle('cont', n.classList.contains('cont'));
		n.replaceWith(nr);
	};
	var nearBottom = function () {
		return body.scrollHeight - body.scrollTop - body.clientHeight < 80;
	};
	var addMsgs = function (list) {
		if (!msgList) {
			return;
		}
		var stick = nearBottom();
		var empty = msgList.querySelector('.myc-empty');
		var fresh = S.last > 0; // nie prvé načítanie miestnosti
		if (!fresh && list.length) {
			S.first = list[0].id;
			var gst = !S.me || S.me.guest;
			S.guestCut = gst && list.length >= 60; // hosť vidí len posledných 60 (0.69.16), staršie po prihlásení
			S.more = !gst && list.length >= 60; // prvé načítanie je 60 najnovších: možno sú aj staršie
			olderBar();
		}
		list.forEach(function (m) {
			if (m.id <= S.last) {
				return;
			}
			if (fresh && !m.mine && !(roomById(S.room) || {}).req && !(roomById(S.room) || {}).spam) {
				var rr = roomById(S.room);
				if (m.reply && S.me && m.reply.uid === S.me.id) {
					ding('reply'); // odpoveď na moju správu: vždy
					notify('↩️ ' + m.user.name + ' ti odpovedal' + (rr ? ' · ' + rr.name : ''), m.e2e ? '🔐 Šifrovaná správa' : m.text);
				} else {
					ding();
					notify(m.user.name + (rr ? ' · ' + rr.name : ''), m.e2e ? '🔐 Šifrovaná správa' : m.text);
				}
			}
			if (empty) {
				empty.remove();
				empty = null;
			}
			if (m.mine) {
				// moja správa prišla skôr cez live/dopyt než odpoveď na odoslanie: dočasná sa odstráni
				var pend = Array.prototype.slice.call(msgList.querySelectorAll('.myc-pending')).filter(function (x) {
					return m.e2e || x.dataset.pend === m.text;
				})[0];
				if (pend) {
					pend.remove();
				}
			}
			msgList.appendChild(msgNode(m, S.lastPrev));
			if (S.typing[m.user.id] || S.typing['b' + m.user.id]) {
				delete S.typing[m.user.id]; // napísal, už nepíše
				delete S.typing['b' + m.user.id]; // 1.0.39: asistent odpovedal
				renderTyping();
			}
			S.lastPrev = m;
			S.last = m.id;
		});
		if (stick && fresh) {
			// dole pri najnovších: v okne ostane najviac 600 správ (staršie sa pri rolovaní hore dotiahnu znova)
			var rows0 = msgList.querySelectorAll('.myc-m[data-id]');
			if (rows0.length > 600) {
				for (var k = 0; k < rows0.length - 500; k++) {
					rows0[k].remove();
				}
				var f0 = msgList.querySelector('.myc-m[data-id]');
				if (f0) {
					f0.classList.remove('cont');
					S.first = +f0.dataset.id;
					S.more = true;
					olderBar();
				}
			}
		}
		if (stick) {
			body.scrollTop = body.scrollHeight;
		} else if (fresh) {
			S.newBelow = (S.newBelow || 0) + list.filter(function (m) {
				return !m.mine;
			}).length;
		}
		downShow();
	};
	// staršie správy pri rolovaní hore (0.68.0): po 50, obraz neposkočí (drží sa správa, ktorú práve čítam)
	var olderBar = function (txt) {
		if (!msgList) {
			return;
		}
		var b = msgList.querySelector('.myc-older');
		if (!b) {
			b = el('div', 'myc-older');
			msgList.insertBefore(b, msgList.firstChild);
		}
		if (txt) {
			b.textContent = txt;
		} else if (S.guestCut && !S.more) {
			b.innerHTML = 'Staršie správy uvidíš po prihlásení · <a href="' + C.login + '">Prihlásiť sa</a>' + (regUrl ? ' · <a href="' + regUrl + '">Zaregistrovať sa</a>' : '');
		} else if (S.more) {
			b.textContent = '';
		} else {
			var f = msgList.querySelector('.myc-m[data-id]');
			b.textContent = f && f._m ? '— Začiatok miestnosti · ' + new Date(f._m.t * 1000).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' }) + ' —' : '';
		}
		b.classList.toggle('on', !!b.textContent);
	};
	var loadOlder = function () {
		if (!msgList || S.set || !S.room || !S.first || !S.more || S.olderBusy) {
			return Promise.resolve(false);
		}
		S.olderBusy = true;
		var seq = S.olderSeq, rid = S.room, list0 = msgList;
		olderBar('Načítavam staršie správy…');
		return api('older?room=' + rid + '&before=' + S.first).then(function (d) {
			S.olderBusy = false;
			if (seq !== S.olderSeq || list0 !== msgList) {
				return false;
			}
			var ms = d.messages || [];
			S.more = !!d.more && ms.length > 0;
			if (ms.length) {
				// kotva: prvá viditeľná správa a jej poloha; po vložení sa zoznam posunie o rozdiel
				var top = body.getBoundingClientRect().top;
				var rows = msgList.querySelectorAll('.myc-m[data-id]');
				var anchor = null, at = 0;
				for (var i = 0; i < rows.length; i++) {
					var rb = rows[i].getBoundingClientRect();
					if (rb.bottom > top) {
						anchor = rows[i];
						at = rb.top;
						break;
					}
				}
				var oldFirst = rows[0] || null;
				var frag = document.createDocumentFragment(), prev = null;
				ms.forEach(function (m) {
					if (msgList.querySelector('[data-id="' + m.id + '"]')) {
						return;
					}
					frag.appendChild(msgNode(m, prev));
					prev = m;
				});
				var bar = msgList.querySelector('.myc-older');
				msgList.insertBefore(frag, bar ? bar.nextSibling : msgList.firstChild);
				if (oldFirst && oldFirst._m && prev) {
					oldFirst.classList.toggle('cont', prev.user.id === oldFirst._m.user.id && oldFirst._m.t - prev.t < 300);
				}
				S.first = ms[0].id;
				if (anchor) {
					S.stickAt = Date.now(); // vlastný posun nie je rolovanie hore
					body.scrollTop += anchor.getBoundingClientRect().top - at;
				}
			}
			olderBar();
			return ms.length > 0;
		}, function (e) {
			S.olderBusy = false;
			olderBar(seq === S.olderSeq ? '⚠ Staršie správy sa nenačítali – skús znova rolovať hore.' : '');
			return false;
		});
	};
	// správa podľa ID: ak je staršia, dotiahne históriu (najviac 1000 správ dozadu)
	var findMsg = function (id, n) {
		var nd = msgList && msgList.querySelector('[data-id="' + id + '"]');
		if (nd || !S.more || !S.first || id >= S.first || (n || 0) >= 20) {
			return Promise.resolve(nd || null);
		}
		return loadOlder().then(function (ok) {
			return ok || S.olderBusy ? findMsg(id, (n || 0) + 1) : (msgList && msgList.querySelector('[data-id="' + id + '"]'));
		});
	};
	// čiara „Nové správy“ (0.77.0): pred prvou neprečítanou správou od iných; ak je vyššie ako obrazovka, posunie sa k nej
	var newSep = function () {
		var rd = S.unreadRd, n = S.unreadN, rid = S.room;
		S.unreadRd = 0;
		findMsg(rd).then(function () {
			if (rid !== S.room || !msgList) {
				return;
			}
			var old = msgList.querySelector('.myc-newsep');
			if (old) {
				old.remove();
			}
			var rows = msgList.querySelectorAll('.myc-m[data-id]');
			var first = null;
			for (var i = 0; i < rows.length; i++) {
				if (+rows[i].dataset.id > rd && !rows[i].classList.contains('mine')) {
					first = rows[i];
					break;
				}
			}
			if (!first) {
				return;
			}
			var sep = el('div', 'myc-newsep');
			sep.setAttribute('role', 'separator');
			var lb = el('span');
			lb.textContent = n > 1 ? 'Nové správy (' + (n > 99 ? '99+' : n) + ')' : 'Nová správa';
			sep.appendChild(lb);
			first.parentNode.insertBefore(sep, first);
			var bt = body.getBoundingClientRect().top;
			var off = sep.getBoundingClientRect().top - bt;
			// celé neprečítané sa zmestia na obrazovku: ostane dole; inak čiara navrch obrazovky
			if (off < 0 || body.scrollHeight - (body.scrollTop + off) > body.clientHeight) {
				S.stuck = false;
				S.stickAt = Date.now();
				body.scrollTop += off - 8;
				S.newBelow = n;
				downShow();
			}
		});
	};
	var olderCheck = function () {
		if (msgList && !S.set && S.more && !S.olderBusy && body.scrollTop < body.clientHeight) {
			loadOlder().then(function (ok) {
				if (ok) {
					setTimeout(olderCheck, 60); // stále pri vrchu (krátke správy): ďalšia dávka
				}
			});
		}
	};
	// --- stĺpce vedľa seba (0.69.0): ďalšie 1 – 2 miestnosti alebo rozhovory na širokej obrazovke (chat na celú obrazovku).
	// Otvorenie: ⊞ v hlavičke (odloží otvorenú miestnosť vedľa), Ctrl+klik alebo stredné tlačidlo na miestnosť v zozname.
	var Panes = (function () {
		var P = { list: [] };
		var MAX = 2;
		var save = function () {
			store.set('panes', P.list.map(function (x) {
				return x.rid;
			}).join(','));
		};
		var fits = function () {
			return APP && root.classList.contains('mode-desktop') && window.innerWidth >= 1000;
		};
		var near = function (x) {
			return x.body.scrollHeight - x.body.scrollTop - x.body.clientHeight < 80;
		};
		var add = function (x, ms, bottom) {
			var stick = near(x);
			ms.forEach(function (m) {
				if (m.id <= x.last || x.list.querySelector('[data-id="' + m.id + '"]')) {
					return;
				}
				var n = msgNode(m, x.prev);
				x.list.appendChild(n);
				x.prev = m;
				x.last = m.id;
				if (!x.first) {
					x.first = m.id;
				}
				var pe = Array.prototype.slice.call(x.list.querySelectorAll('.myc-pending')).filter(function (q) {
					return m.mine && (m.e2e || q.dataset.pend === m.text);
				})[0];
				if (pe) {
					pe.remove();
				}
			});
			if (bottom || stick) {
				x.selfAt = Date.now();
				x.stuck = true;
				x.body.scrollTop = x.body.scrollHeight;
			}
		};
		var load = function (x) {
			x.busy = true;
			return api('older?room=' + x.rid + '&read=1').then(function (d) {
				x.busy = false;
				x.list.textContent = '';
				x.prev = null;
				x.last = 0;
				x.first = 0;
				x.more = !!d.more;
				var ms = d.messages || [];
				if (!ms.length) {
					x.list.appendChild(el('div', 'myc-empty', 'Zatiaľ tu nie sú žiadne správy.'));
				}
				add(x, ms, true);
				x.t = Date.now();
			}, function (e) {
				x.busy = false;
				x.list.textContent = '';
				x.list.appendChild(el('div', 'myc-empty', '⚠ ' + e.message));
			});
		};
		var older = function (x) {
			if (x.busy || !x.more || !x.first) {
				return;
			}
			x.busy = true;
			api('older?room=' + x.rid + '&before=' + x.first).then(function (d) {
				x.busy = false;
				var ms = d.messages || [];
				x.more = !!d.more && ms.length > 0;
				if (!ms.length) {
					return;
				}
				var h0 = x.body.scrollHeight, t0 = x.body.scrollTop;
				var fr = document.createDocumentFragment(), pv = null;
				ms.forEach(function (m) {
					fr.appendChild(msgNode(m, pv));
					pv = m;
				});
				var f0 = x.list.querySelector('.myc-m[data-id]');
				if (f0 && f0._m && pv) {
					f0.classList.toggle('cont', pv.user.id === f0._m.user.id && f0._m.t - pv.t < 300);
				}
				x.list.insertBefore(fr, x.list.firstChild);
				x.first = ms[0].id;
				x.body.scrollTop = t0 + (x.body.scrollHeight - h0);
			}, function () {
				x.busy = false;
			});
		};
		var tick1 = function (x) {
			if (x.busy || !x.last || Date.now() - (x.t || 0) < 2500) {
				return;
			}
			x.busy = true;
			x.t = Date.now();
			api('older?room=' + x.rid + '&after=' + x.last + '&read=1').then(function (d) {
				x.busy = false;
				add(x, d.messages || []);
				(d.edited || []).forEach(function (m) {
					var o = x.list.querySelector('[data-id="' + m.id + '"]');
					if (o) {
						var nn = msgNode(m, null);
						nn.classList.toggle('cont', o.classList.contains('cont'));
						o.replaceWith(nn);
					}
				});
			}, function () {
				x.busy = false;
			});
		};
		var send = function (x) {
			var text = smileys(x.ta.value.trim());
			if (!text) {
				return;
			}
			var r = roomById(x.rid);
			x.ta.value = '';
			Draft.set('p' + x.rid, '');
			var myU = null;
			var mine = document.querySelectorAll('.myc-m.mine');
			if (mine.length && mine[mine.length - 1]._m) {
				myU = mine[mine.length - 1]._m.user;
			}
			var tmp = null;
			try {
				tmp = msgNode({ id: -Date.now(), room: x.rid, user: myU || { id: S.me.id, name: S.me.name, av: '' }, text: text, t: Math.floor(Date.now() / 1000), mine: true, e2e: false, exp: 0, reply: null, rx: [] }, x.prev);
				tmp.classList.add('myc-pending');
				tmp.removeAttribute('data-id');
				tmp.dataset.pend = text;
				var em = x.list.querySelector('.myc-empty');
				if (em) {
					em.remove();
				}
				x.list.appendChild(tmp);
				x.body.scrollTop = x.body.scrollHeight;
			} catch (e) {
				tmp = null;
			}
			(r && r.e2ee ? E2E.encrypt(x.rid, text).then(function (z) {
				return api('messages', { method: 'POST', body: { room: x.rid, text: z.payload, e2e: 1 } });
			}) : api('messages', { method: 'POST', body: { room: x.rid, text: text } })).then(function (m) {
				if (tmp) {
					tmp.remove();
				}
				add(x, [m], true);
			}, function (e) {
				if (tmp) {
					tmp.remove();
				}
				toast(e.message);
				if (!x.ta.value) {
					x.ta.value = text;
					if (!(r && r.e2ee)) {
						Draft.set('p' + x.rid, text);
					}
				}
			});
		};
		var layout = function () {
			root.classList.toggle('has-panes', P.list.length > 0 && fits());
		};
		P.has = function (rid) {
			return P.list.some(function (x) {
				return x.rid === rid;
			});
		};
		P.close = function (rid) {
			P.list = P.list.filter(function (x) {
				if (x.rid === rid) {
					x.el.remove();
					return false;
				}
				return true;
			});
			save();
			layout();
		};
		P.open = function (rid, quiet) {
			var r = roomById(rid);
			if (!r) {
				return;
			}
			if (!fits()) {
				if (!quiet) {
					toast('Stĺpce vedľa seba sú v chate na celú obrazovku v režime Desktop na širokej obrazovke (aspoň 1000 px).');
				}
				return;
			}
			if (P.has(rid)) {
				var ex = P.list.filter(function (x) {
					return x.rid === rid;
				})[0];
				ex.ta && ex.ta.focus();
				return;
			}
			if (P.list.length >= MAX) {
				P.close(P.list[0].rid); // najstarší stĺpec ustúpi
			}
			var x = { rid: rid, last: 0, first: 0, prev: null, more: false, busy: false, t: 0 };
			x.el = el('section', 'myc-pane');
			var hd = el('div', 'myc-phead');
			var ic = r.kind === 'dm' && r.other ? avatarEl(r.other, 'myc-av myc-rav') : el('i', '', r.kind === 'channel' ? r.icon || '#' : slugIcon(r));
			hd.appendChild(ic);
			var nm = el('b');
			nm.textContent = (r.e2ee ? '🔐 ' : '') + r.name;
			nm.title = r.name;
			hd.appendChild(nm);
			var bm = el('button', '', '⤢');
			bm.type = 'button';
			bm.title = 'Otvoriť v hlavnom okne (stĺpec sa zavrie)';
			bm.addEventListener('click', function () {
				P.close(rid);
				goRoom(rid);
			});
			var bx = el('button', '', '✕');
			bx.type = 'button';
			bx.title = 'Zavrieť stĺpec';
			bx.addEventListener('click', function () {
				P.close(rid);
			});
			hd.appendChild(bm);
			hd.appendChild(bx);
			x.el.appendChild(hd);
			x.body = el('div', 'myc-pbody');
			x.list = el('div', 'myc-msgs');
			x.list.appendChild(el('div', 'myc-empty', 'Načítavam…'));
			x.body.appendChild(x.list);
			x.stuck = true;
			x.body.addEventListener('scroll', function () {
				if (Date.now() - (x.selfAt || 0) > 300) {
					x.stuck = near(x);
				}
				if (x.body.scrollTop < 150) {
					older(x);
				}
			});
			// obrázky a náhľady sa načítajú neskôr: pri najnovších ostane dole
			if (window.ResizeObserver) {
				new ResizeObserver(function () {
					if (x.stuck) {
						x.selfAt = Date.now();
						x.body.scrollTop = x.body.scrollHeight;
					}
				}).observe(x.list);
			}
			x.el.appendChild(x.body);
			if (S.me && !S.me.guest) {
				var f = el('form', 'myc-pform');
				x.ta = el('textarea');
				x.ta.rows = 1;
				x.ta.placeholder = 'Napísať do ' + r.name + '…';
				x.ta.maxLength = 2000;
				// rozpísaná správa v stĺpci (0.87.1): kľúč p+id miestnosti, nie v šifrovaných
				if (!r.e2ee) {
					x.ta.value = Draft.get('p' + x.rid);
					x.ta.addEventListener('input', function () {
						Draft.set('p' + x.rid, x.ta.value);
					});
				}
				var sb = el('button', 'myc-btn', '➤');
				sb.type = 'submit';
				sb.title = 'Poslať';
				f.appendChild(x.ta);
				f.appendChild(sb);
				f.addEventListener('submit', function (e) {
					e.preventDefault();
					send(x);
				});
				x.ta.addEventListener('keydown', function (e) {
					var es = myPrefs().enter_send === undefined || +myPrefs().enter_send;
					if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (es || e.ctrlKey)) {
						e.preventDefault();
						send(x);
					}
				});
				x.el.appendChild(f);
			}
			root.querySelector('.myc-shell').appendChild(x.el);
			P.list.push(x);
			save();
			layout();
			load(x);
		};
		// po každom dopyte hlavného chatu: nové správy v stĺpcoch
		P.tick = function () {
			layout();
			P.list.forEach(tick1);
		};
		// po načítaní: stĺpce z minulej návštevy
		P.restore = function () {
			if (P.done) {
				return;
			}
			P.done = true;
			String(store.get('panes') || '').split(',').map(Number).filter(Boolean).forEach(function (rid) {
				if (roomById(rid)) {
					P.open(rid, true);
				}
			});
			save();
		};
		window.addEventListener('resize', layout);
		return P;
	})();
	var loginBox = function (text) {
		foot.innerHTML = '';
		var g = el('div', 'myc-guest');
		g.appendChild(document.createTextNode(text));
		var a = el('a', 'myc-btn', 'Prihlásiť sa');
		a.href = C.login;
		g.appendChild(a);
		foot.appendChild(g);
	};
	// hosť: zvolí si prezývku (2 až 24 znakov), web mu vydá kľúč, ktorý si pamätá prehliadač
	var guestForm = function (nick) {
		foot.innerHTML = '';
		var f = el('form', 'myc-form');
		var inp = el('input');
		inp.type = 'text';
		inp.maxLength = 24;
		inp.placeholder = 'Tvoja prezývka';
		inp.value = nick || '';
		inp.className = 'myc-nick';
		var btn = el('button', '', 'Písať ako hosť');
		btn.type = 'submit';
		f.appendChild(inp);
		f.appendChild(btn);
		foot.appendChild(f);
		var note = el('div', 'myc-note');
		note.innerHTML = '<span>Hosť môže písať len text' + (C.guestDay > 0 ? ', ' + C.guestDay + ' správ za deň' : '') + '.</span>';
		var a = el('a', '', 'Prihlásiť sa');
		a.href = C.login;
		note.appendChild(a);
		foot.appendChild(note);
		inp.addEventListener('keydown', function (e) {
			e.stopPropagation();
		});
		f.addEventListener('submit', function (e) {
			e.preventDefault();
			btn.disabled = true;
			api('guest', { method: 'POST', body: { nick: inp.value } }).then(function (d) {
				S.guestTok = d.token;
				store.set('guest', d.token);
				S.me = { id: '', name: d.nick, guest: true, left: C.guestDay > 0 ? C.guestDay : -1, blocked: '' };
				renderComposer();
				poll(true);
			}, function (err) {
				toast(err.message);
				btn.disabled = false;
			});
		});
	};
	// ---------------------------------------------------------------- Smajlíky: výber, vlastné (:kod:), výrobňa
	var Emo = {
		list: C.emoji || [],
		at: Date.now(),
		map: {},
		cats: [
			["😀","Smajlíky a emócie","😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 🫠 😉 😊 😇 🥰 😍 🤩 😘 😗 ☺️ 😚 😙 🥲 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🫢 🫣 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 🫥 😶‍🌫️ 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 😵‍💫 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 🫤 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 🥹 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 ☠️ 💩 🤡 👹 👺 👻 👽 👾 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾 🙈 🙉 🙊 💌 💘 💝 💖 💗 💓 💞 💕 💟 ❣️ 💔 ❤️‍🔥 ❤️‍🩹 ❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍 💋 💯 💢 💥 💫 💦 💨 🕳️ 💬 👁️‍🗨️ 🗨️ 🗯️ 💭 💤"],
			["👋","Ľudia a telo","👋 🤚 🖐️ ✋ 🖖 🫱 🫲 🫳 🫴 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 🖕 👇 ☝️ 🫵 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾 🦿 🦵 🦶 👂 🦻 👃 🧠 🫀 🫁 🦷 🦴 👀 👁️ 👅 👄 🫦 👶 🧒 👦 👧 🧑 👱 👨 🧔 🧔‍♂️ 🧔‍♀️ 👨‍🦰 👨‍🦱 👨‍🦳 👨‍🦲 👩 👩‍🦰 🧑‍🦰 👩‍🦱 🧑‍🦱 👩‍🦳 🧑‍🦳 👩‍🦲 🧑‍🦲 👱‍♀️ 👱‍♂️ 🧓 👴 👵 🙍 🙍‍♂️ 🙍‍♀️ 🙎 🙎‍♂️ 🙎‍♀️ 🙅 🙅‍♂️ 🙅‍♀️ 🙆 🙆‍♂️ 🙆‍♀️ 💁 💁‍♂️ 💁‍♀️ 🙋 🙋‍♂️ 🙋‍♀️ 🧏 🧏‍♂️ 🧏‍♀️ 🙇 🙇‍♂️ 🙇‍♀️ 🤦 🤦‍♂️ 🤦‍♀️ 🤷 🤷‍♂️ 🤷‍♀️ 🧑‍⚕️ 👨‍⚕️ 👩‍⚕️ 🧑‍🎓 👨‍🎓 👩‍🎓 🧑‍🏫 👨‍🏫 👩‍🏫 🧑‍⚖️ 👨‍⚖️ 👩‍⚖️ 🧑‍🌾 👨‍🌾 👩‍🌾 🧑‍🍳 👨‍🍳 👩‍🍳 🧑‍🔧 👨‍🔧 👩‍🔧 🧑‍🏭 👨‍🏭 👩‍🏭 🧑‍💼 👨‍💼 👩‍💼 🧑‍🔬 👨‍🔬 👩‍🔬 🧑‍💻 👨‍💻 👩‍💻 🧑‍🎤 👨‍🎤 👩‍🎤 🧑‍🎨 👨‍🎨 👩‍🎨 🧑‍✈️ 👨‍✈️ 👩‍✈️ 🧑‍🚀 👨‍🚀 👩‍🚀 🧑‍🚒 👨‍🚒 👩‍🚒 👮 👮‍♂️ 👮‍♀️ 🕵️ 🕵️‍♂️ 🕵️‍♀️ 💂 💂‍♂️ 💂‍♀️ 🥷 👷 👷‍♂️ 👷‍♀️ 🫅 🤴 👸 👳 👳‍♂️ 👳‍♀️ 👲 🧕 🤵 🤵‍♂️ 🤵‍♀️ 👰 👰‍♂️ 👰‍♀️ 🤰 🫃 🫄 🤱 👩‍🍼 👨‍🍼 🧑‍🍼 👼 🎅 🤶 🧑‍🎄 🦸 🦸‍♂️ 🦸‍♀️ 🦹 🦹‍♂️ 🦹‍♀️ 🧙 🧙‍♂️ 🧙‍♀️ 🧚 🧚‍♂️ 🧚‍♀️ 🧛 🧛‍♂️ 🧛‍♀️ 🧜 🧜‍♂️ 🧜‍♀️ 🧝 🧝‍♂️ 🧝‍♀️ 🧞 🧞‍♂️ 🧞‍♀️ 🧟 🧟‍♂️ 🧟‍♀️ 🧌 💆 💆‍♂️ 💆‍♀️ 💇 💇‍♂️ 💇‍♀️ 🚶 🚶‍♂️ 🚶‍♀️ 🧍 🧍‍♂️ 🧍‍♀️ 🧎 🧎‍♂️ 🧎‍♀️ 🧑‍🦯 👨‍🦯 👩‍🦯 🧑‍🦼 👨‍🦼 👩‍🦼 🧑‍🦽 👨‍🦽 👩‍🦽 🏃 🏃‍♂️ 🏃‍♀️ 💃 🕺 🕴️ 👯 👯‍♂️ 👯‍♀️ 🧖 🧖‍♂️ 🧖‍♀️ 🧗 🧗‍♂️ 🧗‍♀️ 🤺 🏇 ⛷️ 🏂 🏌️ 🏌️‍♂️ 🏌️‍♀️ 🏄 🏄‍♂️ 🏄‍♀️ 🚣 🚣‍♂️ 🚣‍♀️ 🏊 🏊‍♂️ 🏊‍♀️ ⛹️ ⛹️‍♂️ ⛹️‍♀️ 🏋️ 🏋️‍♂️ 🏋️‍♀️ 🚴 🚴‍♂️ 🚴‍♀️ 🚵 🚵‍♂️ 🚵‍♀️ 🤸 🤸‍♂️ 🤸‍♀️ 🤼 🤼‍♂️ 🤼‍♀️ 🤽 🤽‍♂️ 🤽‍♀️ 🤾 🤾‍♂️ 🤾‍♀️ 🤹 🤹‍♂️ 🤹‍♀️ 🧘 🧘‍♂️ 🧘‍♀️ 🛀 🛌 🧑‍🤝‍🧑 👭 👫 👬 💏 👩‍❤️‍💋‍👨 👨‍❤️‍💋‍👨 👩‍❤️‍💋‍👩 💑 👩‍❤️‍👨 👨‍❤️‍👨 👩‍❤️‍👩 👨‍👩‍👦 👨‍👩‍👧 👨‍👩‍👧‍👦 👨‍👩‍👦‍👦 👨‍👩‍👧‍👧 👨‍👨‍👦 👨‍👨‍👧 👨‍👨‍👧‍👦 👨‍👨‍👦‍👦 👨‍👨‍👧‍👧 👩‍👩‍👦 👩‍👩‍👧 👩‍👩‍👧‍👦 👩‍👩‍👦‍👦 👩‍👩‍👧‍👧 👨‍👦 👨‍👦‍👦 👨‍👧 👨‍👧‍👦 👨‍👧‍👧 👩‍👦 👩‍👦‍👦 👩‍👧 👩‍👧‍👦 👩‍👧‍👧 🗣️ 👤 👥 🫂 👪 👣"],
			["🐶","Zvieratá a príroda","🐵 🐒 🦍 🦧 🐶 🐕 🦮 🐕‍🦺 🐩 🐺 🦊 🦝 🐱 🐈 🐈‍⬛ 🦁 🐯 🐅 🐆 🐴 🐎 🦄 🦓 🦌 🦬 🐮 🐂 🐃 🐄 🐷 🐖 🐗 🐽 🐏 🐑 🐐 🐪 🐫 🦙 🦒 🐘 🦣 🦏 🦛 🐭 🐁 🐀 🐹 🐰 🐇 🐿️ 🦫 🦔 🦇 🐻 🐻‍❄️ 🐨 🐼 🦥 🦦 🦨 🦘 🦡 🐾 🦃 🐔 🐓 🐣 🐤 🐥 🐦 🐧 🕊️ 🦅 🦆 🦢 🦉 🦤 🪶 🦩 🦚 🦜 🐸 🐊 🐢 🦎 🐍 🐲 🐉 🦕 🦖 🐳 🐋 🐬 🦭 🐟 🐠 🐡 🦈 🐙 🐚 🪸 🐌 🦋 🐛 🐜 🐝 🪲 🐞 🦗 🪳 🕷️ 🕸️ 🦂 🦟 🪰 🪱 🦠 💐 🌸 💮 🪷 🏵️ 🌹 🥀 🌺 🌻 🌼 🌷 🌱 🪴 🌲 🌳 🌴 🌵 🌾 🌿 ☘️ 🍀 🍁 🍂 🍃 🪹 🪺 🍄"],
			["🍕","Jedlo a pitie","🍇 🍈 🍉 🍊 🍋 🍌 🍍 🥭 🍎 🍏 🍐 🍑 🍒 🍓 🫐 🥝 🍅 🫒 🥥 🥑 🍆 🥔 🥕 🌽 🌶️ 🫑 🥒 🥬 🥦 🧄 🧅 🥜 🫘 🌰 🍞 🥐 🥖 🫓 🥨 🥯 🥞 🧇 🧀 🍖 🍗 🥩 🥓 🍔 🍟 🍕 🌭 🥪 🌮 🌯 🫔 🥙 🧆 🥚 🍳 🥘 🍲 🫕 🥣 🥗 🍿 🧈 🧂 🥫 🍱 🍘 🍙 🍚 🍛 🍜 🍝 🍠 🍢 🍣 🍤 🍥 🥮 🍡 🥟 🥠 🥡 🦀 🦞 🦐 🦑 🦪 🍦 🍧 🍨 🍩 🍪 🎂 🍰 🧁 🥧 🍫 🍬 🍭 🍮 🍯 🍼 🥛 ☕ 🫖 🍵 🍶 🍾 🍷 🍸 🍹 🍺 🍻 🥂 🥃 🫗 🥤 🧋 🧃 🧉 🧊 🥢 🍽️ 🍴 🥄 🔪 🫙 🏺"],
			["⚽","Aktivity a šport","🎃 🎄 🎆 🎇 🧨 ✨ 🎈 🎉 🎊 🎋 🎍 🎎 🎏 🎐 🎑 🧧 🎀 🎁 🎗️ 🎟️ 🎫 🎖️ 🏆 🏅 🥇 🥈 🥉 ⚽ ⚾ 🥎 🏀 🏐 🏈 🏉 🎾 🥏 🎳 🏏 🏑 🏒 🥍 🏓 🏸 🥊 🥋 🥅 ⛳ ⛸️ 🎣 🤿 🎽 🎿 🛷 🥌 🎯 🪀 🪁 🔫 🎱 🔮 🪄 🎮 🕹️ 🎰 🎲 🧩 🧸 🪅 🪩 🪆 ♠️ ♥️ ♦️ ♣️ ♟️ 🃏 🀄 🎴 🎭 🖼️ 🎨 🧵 🪡 🧶 🪢"],
			["🚗","Cestovanie a miesta","🌍 🌎 🌏 🌐 🗺️ 🗾 🧭 🏔️ ⛰️ 🌋 🗻 🏕️ 🏖️ 🏜️ 🏝️ 🏞️ 🏟️ 🏛️ 🏗️ 🧱 🪨 🪵 🛖 🏘️ 🏚️ 🏠 🏡 🏢 🏣 🏤 🏥 🏦 🏨 🏩 🏪 🏫 🏬 🏭 🏯 🏰 💒 🗼 🗽 ⛪ 🕌 🛕 🕍 ⛩️ 🕋 ⛲ ⛺ 🌁 🌃 🏙️ 🌄 🌅 🌆 🌇 🌉 ♨️ 🎠 🛝 🎡 🎢 💈 🎪 🚂 🚃 🚄 🚅 🚆 🚇 🚈 🚉 🚊 🚝 🚞 🚋 🚌 🚍 🚎 🚐 🚑 🚒 🚓 🚔 🚕 🚖 🚗 🚘 🚙 🛻 🚚 🚛 🚜 🏎️ 🏍️ 🛵 🦽 🦼 🛺 🚲 🛴 🛹 🛼 🚏 🛣️ 🛤️ 🛢️ ⛽ 🛞 🚨 🚥 🚦 🛑 🚧 ⚓ 🛟 ⛵ 🛶 🚤 🛳️ ⛴️ 🛥️ 🚢 ✈️ 🛩️ 🛫 🛬 🪂 💺 🚁 🚟 🚠 🚡 🛰️ 🚀 🛸 🛎️ 🧳 ⌛ ⏳ ⌚ ⏰ ⏱️ ⏲️ 🕰️ 🕛 🕧 🕐 🕜 🕑 🕝 🕒 🕞 🕓 🕟 🕔 🕠 🕕 🕡 🕖 🕢 🕗 🕣 🕘 🕤 🕙 🕥 🕚 🕦 🌑 🌒 🌓 🌔 🌕 🌖 🌗 🌘 🌙 🌚 🌛 🌜 🌡️ ☀️ 🌝 🌞 🪐 ⭐ 🌟 🌠 🌌 ☁️ ⛅ ⛈️ 🌤️ 🌥️ 🌦️ 🌧️ 🌨️ 🌩️ 🌪️ 🌫️ 🌬️ 🌀 🌈 🌂 ☂️ ☔ ⛱️ ⚡ ❄️ ☃️ ⛄ ☄️ 🔥 💧 🌊"],
			["💡","Predmety","👓 🕶️ 🥽 🥼 🦺 👔 👕 👖 🧣 🧤 🧥 🧦 👗 👘 🥻 🩱 🩲 🩳 👙 👚 👛 👜 👝 🛍️ 🎒 🩴 👞 👟 🥾 🥿 👠 👡 🩰 👢 👑 👒 🎩 🎓 🧢 🪖 ⛑️ 📿 💄 💍 💎 🔇 🔈 🔉 🔊 📢 📣 📯 🔔 🔕 🎼 🎵 🎶 🎙️ 🎚️ 🎛️ 🎤 🎧 📻 🎷 🪗 🎸 🎹 🎺 🎻 🪕 🥁 🪘 📱 📲 ☎️ 📞 📟 📠 🔋 🪫 🔌 💻 🖥️ 🖨️ ⌨️ 🖱️ 🖲️ 💽 💾 💿 📀 🧮 🎥 🎞️ 📽️ 🎬 📺 📷 📸 📹 📼 🔍 🔎 🕯️ 💡 🔦 🏮 🪔 📔 📕 📖 📗 📘 📙 📚 📓 📒 📃 📜 📄 📰 🗞️ 📑 🔖 🏷️ 💰 🪙 💴 💵 💶 💷 💸 💳 🧾 💹 ✉️ 📧 📨 📩 📤 📥 📦 📫 📪 📬 📭 📮 🗳️ ✏️ ✒️ 🖋️ 🖊️ 🖌️ 🖍️ 📝 💼 📁 📂 🗂️ 📅 📆 🗒️ 🗓️ 📇 📈 📉 📊 📋 📌 📍 📎 🖇️ 📏 📐 ✂️ 🗃️ 🗄️ 🗑️ 🔒 🔓 🔏 🔐 🔑 🗝️ 🔨 🪓 ⛏️ ⚒️ 🛠️ 🗡️ ⚔️ 💣 🪃 🏹 🛡️ 🪚 🔧 🪛 🔩 ⚙️ 🗜️ ⚖️ 🦯 🔗 ⛓️ 🪝 🧰 🧲 🪜 ⚗️ 🧪 🧫 🧬 🔬 🔭 📡 💉 🩸 💊 🩹 🩼 🩺 🩻 🚪 🛗 🪞 🪟 🛏️ 🛋️ 🪑 🚽 🪠 🚿 🛁 🪤 🪒 🧴 🧷 🧹 🧺 🧻 🪣 🧼 🫧 🪥 🧽 🧯 🛒 🚬 ⚰️ 🪦 ⚱️ 🧿 🪬 🗿 🪧 🪪"],
			["❤️","Symboly","🏧 🚮 🚰 ♿ 🚹 🚺 🚻 🚼 🚾 🛂 🛃 🛄 🛅 ⚠️ 🚸 ⛔ 🚫 🚳 🚭 🚯 🚱 🚷 📵 🔞 ☢️ ☣️ ⬆️ ↗️ ➡️ ↘️ ⬇️ ↙️ ⬅️ ↖️ ↕️ ↔️ ↩️ ↪️ ⤴️ ⤵️ 🔃 🔄 🔙 🔚 🔛 🔜 🔝 🛐 ⚛️ 🕉️ ✡️ ☸️ ☯️ ✝️ ☦️ ☪️ ☮️ 🕎 🔯 ♈ ♉ ♊ ♋ ♌ ♍ ♎ ♏ ♐ ♑ ♒ ♓ ⛎ 🔀 🔁 🔂 ▶️ ⏩ ⏭️ ⏯️ ◀️ ⏪ ⏮️ 🔼 ⏫ 🔽 ⏬ ⏸️ ⏹️ ⏺️ ⏏️ 🎦 🔅 🔆 📶 📳 📴 ♀️ ♂️ ⚧️ ✖️ ➕ ➖ ➗ 🟰 ♾️ ‼️ ⁉️ ❓ ❔ ❕ ❗ 〰️ 💱 💲 ⚕️ ♻️ ⚜️ 🔱 📛 🔰 ⭕ ✅ ☑️ ✔️ ❌ ❎ ➰ ➿ 〽️ ✳️ ✴️ ❇️ ©️ ®️ ™️ #️⃣ *️⃣ 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 🔠 🔡 🔢 🔣 🔤 🅰️ 🆎 🅱️ 🆑 🆒 🆓 ℹ️ 🆔 Ⓜ️ 🆕 🆖 🅾️ 🆗 🅿️ 🆘 🆙 🆚 🈁 🈂️ 🈷️ 🈶 🈯 🉐 🈹 🈚 🈲 🉑 🈸 🈴 🈳 ㊗️ ㊙️ 🈺 🈵 🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫ ⚪ 🟥 🟧 🟨 🟩 🟦 🟪 🟫 ⬛ ⬜ ◼️ ◻️ ◾ ◽ ▪️ ▫️ 🔶 🔷 🔸 🔹 🔺 🔻 💠 🔘 🔳 🔲"],
			["🏁","Vlajky","🇸🇰 🇨🇿 🇪🇺 🇺🇦 🇭🇺 🇵🇱 🇦🇹 🇩🇪 🇬🇧 🇺🇸 🇮🇹 🇫🇷 🇪🇸 🇭🇷 🏁 🚩 🎌 🏴 🏳️ 🏳️‍🌈 🏳️‍⚧️ 🏴‍☠️ 🇦🇨 🇦🇩 🇦🇪 🇦🇫 🇦🇬 🇦🇮 🇦🇱 🇦🇲 🇦🇴 🇦🇶 🇦🇷 🇦🇸 🇦🇺 🇦🇼 🇦🇽 🇦🇿 🇧🇦 🇧🇧 🇧🇩 🇧🇪 🇧🇫 🇧🇬 🇧🇭 🇧🇮 🇧🇯 🇧🇱 🇧🇲 🇧🇳 🇧🇴 🇧🇶 🇧🇷 🇧🇸 🇧🇹 🇧🇻 🇧🇼 🇧🇾 🇧🇿 🇨🇦 🇨🇨 🇨🇩 🇨🇫 🇨🇬 🇨🇭 🇨🇮 🇨🇰 🇨🇱 🇨🇲 🇨🇳 🇨🇴 🇨🇵 🇨🇷 🇨🇺 🇨🇻 🇨🇼 🇨🇽 🇨🇾 🇩🇬 🇩🇯 🇩🇰 🇩🇲 🇩🇴 🇩🇿 🇪🇦 🇪🇨 🇪🇪 🇪🇬 🇪🇭 🇪🇷 🇪🇹 🇫🇮 🇫🇯 🇫🇰 🇫🇲 🇫🇴 🇬🇦 🇬🇩 🇬🇪 🇬🇫 🇬🇬 🇬🇭 🇬🇮 🇬🇱 🇬🇲 🇬🇳 🇬🇵 🇬🇶 🇬🇷 🇬🇸 🇬🇹 🇬🇺 🇬🇼 🇬🇾 🇭🇰 🇭🇲 🇭🇳 🇭🇹 🇮🇨 🇮🇩 🇮🇪 🇮🇱 🇮🇲 🇮🇳 🇮🇴 🇮🇶 🇮🇷 🇮🇸 🇯🇪 🇯🇲 🇯🇴 🇯🇵 🇰🇪 🇰🇬 🇰🇭 🇰🇮 🇰🇲 🇰🇳 🇰🇵 🇰🇷 🇰🇼 🇰🇾 🇰🇿 🇱🇦 🇱🇧 🇱🇨 🇱🇮 🇱🇰 🇱🇷 🇱🇸 🇱🇹 🇱🇺 🇱🇻 🇱🇾 🇲🇦 🇲🇨 🇲🇩 🇲🇪 🇲🇫 🇲🇬 🇲🇭 🇲🇰 🇲🇱 🇲🇲 🇲🇳 🇲🇴 🇲🇵 🇲🇶 🇲🇷 🇲🇸 🇲🇹 🇲🇺 🇲🇻 🇲🇼 🇲🇽 🇲🇾 🇲🇿 🇳🇦 🇳🇨 🇳🇪 🇳🇫 🇳🇬 🇳🇮 🇳🇱 🇳🇴 🇳🇵 🇳🇷 🇳🇺 🇳🇿 🇴🇲 🇵🇦 🇵🇪 🇵🇫 🇵🇬 🇵🇭 🇵🇰 🇵🇲 🇵🇳 🇵🇷 🇵🇸 🇵🇹 🇵🇼 🇵🇾 🇶🇦 🇷🇪 🇷🇴 🇷🇸 🇷🇺 🇷🇼 🇸🇦 🇸🇧 🇸🇨 🇸🇩 🇸🇪 🇸🇬 🇸🇭 🇸🇮 🇸🇯 🇸🇱 🇸🇲 🇸🇳 🇸🇴 🇸🇷 🇸🇸 🇸🇹 🇸🇻 🇸🇽 🇸🇾 🇸🇿 🇹🇦 🇹🇨 🇹🇩 🇹🇫 🇹🇬 🇹🇭 🇹🇯 🇹🇰 🇹🇱 🇹🇲 🇹🇳 🇹🇴 🇹🇷 🇹🇹 🇹🇻 🇹🇼 🇹🇿 🇺🇬 🇺🇲 🇺🇳 🇺🇾 🇺🇿 🇻🇦 🇻🇨 🇻🇪 🇻🇬 🇻🇮 🇻🇳 🇻🇺 🇼🇫 🇼🇸 🇽🇰 🇾🇪 🇾🇹 🇿🇦 🇿🇲 🇿🇼 🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏴󠁧󠁢󠁳󠁣󠁴󠁿 🏴󠁧󠁢󠁷󠁬󠁳󠁿"]
		],
		reMix: null,
		// 1.0.0: odtieň pleti – pridá sa k smajlíkom rúk a ľudí (👍 → 👍🏽); vlastné smajlíky a ostatné bez zmeny
		tone: function (v) {
			var t = (myPrefs() || {}).emo_tone;
			if (!t || !v || v.charAt(0) === ':') {
				return v;
			}
			try {
				var cps = Array.from(v.replace(/\uFE0F/g, ''));
				if (!cps.length || /[\u{1F3FB}-\u{1F3FF}]/u.test(v) || !/^\p{Emoji_Modifier_Base}$/u.test(cps[0]) || (v.match(/\p{Emoji_Modifier_Base}/gu) || []).length > 1) {
					return v; // rodiny a dvojice nechá tak
				}
				cps.splice(1, 0, String.fromCodePoint(parseInt(t, 16)));
				var r = cps.join('');
				// ZWJ sekvencie (🤦‍♂️) potrebujú za znakom pohlavia znova FE0F
				return r.replace(/(\u200D[\u2640\u2642])/g, '$1\uFE0F');
			} catch (e) {
				return v;
			}
		},
		// 0.99.7: slovenské kľúčové slová pre hľadanie a návrhy pri písaní :slovo
		kw: "😀 usmev smiech radost stastny veselo uskrn|😃 usmev radost nadseny veselo|😄 smiech usmev radost veselo|😁 uskrn zuby smiech radost|😆 smiech chichot zmuzile oci|😅 pot ufff smiech nervozny uff|🤣 rehot smiech valam sa lol|😂 smiech slzy lol rehot plac od smiechu|🙂 usmev ok jemny|🙃 hore nohami ironia|😉 zmurk zmurkam|😊 usmev hanblivy radost spokojny|😇 anjel nevinny svaty|🥰 laska zamilovany srdiecka|😍 zamilovany laska srdce oci krasne|🤩 hviezdy nadseny wow uzasne|😘 pusa bozk|😋 mnam chutne jedlo jazyk|😛 jazyk vyplazeny|😜 jazyk zmurk sranda blazon|🤪 blazon sialeny crazy|🤑 peniaze prachy bohaty|🤗 objatie objimam|🤭 ups chichot ruka|🤫 ticho pst tajomstvo|🤔 premyslam hmm neviem rozmyslam|🤐 zips mlcim tajomstvo|🤨 podozrivy obocie hm|😐 neutralny bez vyrazu|😑 bez vyrazu nuda|😶 bez slov ticho|😏 usmesek ironia|😒 nespokojny otravny|🙄 oci prevracanie otravny|😬 grimasa ups trapne|🤥 klamar luhar pinocchio|😌 ulava pokoj spokojny|😔 smutny zamysleny|😪 ospaly|🤤 slintam chutne|😴 spim spanok unaveny zzz|😷 ruzko chory maska covid|🤒 chory teplota horucka|🤕 zraneny obvaz|🤢 zle mi nevolno grc|🤮 zvracanie grc fuj|🤧 kychanie nadcha|🥵 horuco teplo pot leto|🥶 zima mraz zimno|🥴 opity motam sa|😵 omamny zavrat|🤯 vybuch hlavy sok wow|🤠 kovboj|🥳 oslava parti narodeniny party|😎 cool okuliare pohoda|🤓 bifl nerd okuliare|🧐 monokel skumam|😕 zmateny neviem|😟 ustarany obavy|🙁 smutny|☹️ smutny mrzuty|😮 prekvapeny ooo|😯 prekvapeny|😲 sok prekvapeny|😳 trapne cerveny zahanbeny|🥺 prosim smutne oci|🥹 dojaty slzy|😨 strach vystraseny|😰 strach pot ustarany|😥 smutny ulava|😢 plac slza smutny|😭 plac revem smutny|😱 kric hrozne strach sok|😖 zmateny trapenie|😣 vydrz napatie|😞 sklamany smutny|😓 pot tazke|😩 unaveny zufalstvo|😫 unaveny vycerpany|🥱 zivam nuda unaveny|😤 nahnevany para|😡 nahnevany zlost hnev|😠 nahnevany hnev|🤬 nadavky zlost hnev|😈 diabol cert zlobivy|👿 diabol cert zly|💀 lebka smrt mrtvy|☠️ lebka smrt jed|💩 hovno kakanie|🤡 klaun sasko|👻 duch strasidlo|👽 mimozemstan ufo|🤖 robot ai|😺 macka usmev|😹 macka smiech|😻 macka zamilovana|🙈 opica nevidim|🙉 opica nepocujem|🙊 opica mlcim|❤️ srdce laska cervene lubim|💘 srdce laska sip|💖 srdce trblietave laska|💕 srdiecka laska|💔 zlomene srdce smutok|🧡 srdce oranzove|💛 srdce zlte|💚 srdce zelene|💙 srdce modre|💜 srdce fialove|🖤 srdce cierne|🤍 srdce biele|❤️‍🔥 srdce ohen vasen|💋 pusa bozk pery|💯 sto percent presne|💢 hnev zlost|💥 bum vybuch|💫 zavrat hviezdy|💦 kvapky pot voda|💨 vietor rychlo prec|💬 bublina sprava rec|💭 myslienka bublina|💤 spanok zzz|👋 ahoj cau mavam pozdrav|✋ stop ruka|🖖 vulkan spock|👌 ok super perfektne|🤌 taliansky prsty|✌️ mier victoria vitazstvo|🤞 drzim palce stastie|🤟 lubim ta|🤘 rock metal|🤙 zavolaj cau|👈 vlavo|👉 vpravo|👆 hore|👇 dole|☝️ pozor jeden|👍 palec hore like ok super suhlas dobre|👎 palec dole zle nesuhlas dislike|✊ past|👊 past uder|👏 potlesk tlieskam bravo|🙌 hura slava oslava|🫶 srdce ruky laska|🤝 podanie ruky dohoda|🙏 prosim dakujem modlitba|✍️ pisem|💪 sila svaly posilnovna|🧠 mozog rozum|👀 oci pozeram|👁️ oko|👅 jazyk|👄 usta pery|👶 babo dieta|🧒 dieta|👦 chlapec|👧 dievca|👨 muz|👩 zena|🧓 starec|👴 dedko|👵 babka|🤦 facepalm hanba|🤷 neviem pokrcenie|🙋 hlasim sa ja|🙇 poklona prepac|💃 tanec tancujem|🕺 tanec tancujem|🏃 beh behat|🚶 chodza prechadzka|👪 rodina|🐶 pes psik havo|🐱 macka mnau|🐭 mys|🐹 skrecok|🐰 zajac kralik|🦊 liska|🐻 medved|🐼 panda|🐨 koala|🐯 tiger|🦁 lev|🐮 krava|🐷 prasa|🐸 zaba|🐵 opica|🐔 slepka|🐧 tucniak|🐦 vtak|🦅 orol|🦉 sova|🦆 kacka|🐴 kon|🦄 jednorozec|🐝 vcela|🦋 motyl|🐌 slimak|🐞 lienka|🕷️ pavuk|🐢 korytnacka|🐍 had|🦖 dinosaurus|🐙 chobotnica|🐟 ryba|🐬 delfin|🐳 velryba|🦈 zralok|🐺 vlk|🐗 diviak|🦌 jelen|🐿️ veverica|🦔 jez|🦇 netopier|🌹 ruza kvet|🌻 slnecnica kvet|🌷 tulipan kvet|🌸 kvet sakura jar|💐 kytica kvety|🌲 strom ihlican les|🌳 strom|🌴 palma dovolenka|🌵 kaktus|🍀 stvorlistok stastie|🍁 javor jesen list|🍂 listie jesen|🍄 hriba huba|🍎 jablko|🍐 hruska|🍊 pomaranc|🍋 citron|🍌 banan|🍉 melon|🍇 hrozno|🍓 jahoda|🍒 ceresne|🍑 broskyna|🥝 kiwi|🍅 paradajka|🥑 avokado|🥕 mrkva|🌽 kukurica|🌶️ papricka pikantne|🥒 uhorka|🥔 zemiak|🧄 cesnak|🧅 cibula|🍞 chlieb|🥐 croissant rozok|🥖 bageta|🥨 pracel|🧀 syr|🥚 vajce|🍳 vajicka panvica|🥓 slanina|🍗 kuracie stehno|🍖 maso|🍔 hamburger burger|🍟 hranolky|🍕 pizza|🌭 parok hotdog|🥪 sendvic|🌮 taco|🍝 cestoviny spagety|🍜 polievka rezance|🍲 gulas polievka hrniec|🍣 susi|🍦 zmrzlina|🍩 sisky donut|🍪 susienka keks|🎂 torta narodeniny|🍰 kolac zakusok|🧁 muffin|🍫 cokolada|🍬 cukrik|🍭 lizanka|🍯 med|☕ kava kavicka|🍵 caj|🥛 mlieko|🍺 pivo pivko|🍻 pivo na zdravie pripijam|🥂 sampanske pripitok na zdravie|🍷 vino|🍸 koktail|🍹 koktail drink leto|🥃 whisky borovicka panak|🍾 sampanske oslava|🧊 lad|🎉 oslava party gratulujem konfety|🎊 oslava konfety|🎈 balon oslava|🎁 darcek prekvapenie|🎂 narodeniny|🎄 vianoce stromcek|🎅 mikulas santa vianoce|🎃 halloween tekvica|🎆 ohnostroj silvester|✨ iskry trblietky magia|🏆 pohar vitaz trofej|🥇 zlato prvy|🥈 striebro druhy|🥉 bronz treti|🏅 medaila|⚽ futbal lopta|🏀 basketbal|🏐 volejbal|🎾 tenis|🏒 hokej|🏓 pingpong|🎱 biliard snooker gula|🎯 terc presne|🎮 hra hry gamepad|🎲 kocka hra|🧩 puzzle|🎸 gitara hudba|🎹 klavir|🎤 mikrofon spev karaoke|🎧 sluchadla hudba|🎵 nota hudba|🎶 hudba noty|🎬 film klapka|🎨 malovanie umenie|🚗 auto|🚕 taxi|🚌 autobus|🚑 sanitka|🚒 hasici hasicske auto prud|🚓 policia|🚜 traktor|🏍️ motorka|🚲 bicykel|🛴 kolobezka|🚂 vlak masina|🚆 vlak|✈️ lietadlo let dovolenka|🚀 raketa rychlo start|🛸 ufo|🚢 lod|⛵ plachetnica|🏠 dom domov|🏡 dom zahrada|🏢 budova kancelaria|🏥 nemocnica|🏫 skola|⛪ kostol|🏰 hrad|🏔️ hory vrch|⛰️ hora|🏕️ kemping stan|🏖️ plaz dovolenka more|🌍 zem svet planeta|🌙 mesiac noc|☀️ slnko slnecno|⭐ hviezda|🌟 hviezda|☁️ oblak zamracene|⛅ polooblacno|🌧️ dazd prsi|⛈️ burka|🌩️ blesk|❄️ snehova vlocka sneh zima|☃️ snehuliak|⛄ snehuliak|🌈 duha|☔ dazdnik dazd|⚡ blesk rychlo elektrina|🔥 ohen super horuci hot|💧 kvapka voda|🌊 vlna more voda|⌚ hodinky|⏰ budik cas|⏳ presypacie hodiny cas|📱 mobil telefon|💻 pocitac notebook|🖥️ pocitac monitor|⌨️ klavesnica|🖱️ mys pocitac|📷 fotak fotka|📸 fotka blesk|📺 televizor tv|📻 radio|🔔 zvoncek upozornenie|🔕 stlmene ticho|📢 oznam reproduktor|💡 napad ziarovka|🔦 baterka|📚 knihy citanie|📖 kniha|📰 noviny spravy|✏️ ceruzka|📝 poznamka zapisok|📌 pripinacik|📎 spinka priloha|✂️ noznice|🔒 zamok zamknute|🔓 odomknute|🔑 kluc|🔨 kladivo|🔧 klic oprava|⚙️ nastavenia ozubene koliesko|💰 peniaze vrece|💵 doláre peniaze|💶 eura peniaze|💳 karta platba|📈 rast graf hore|📉 pokles graf dole|📊 graf statistika|📅 kalendar datum|✉️ obalka mail list|📦 balik|🛒 nakup kosik|💊 tabletka liek|💉 injekcia ockovanie|🩺 lekar stetoskop|🚬 cigareta fajcenie|⚰️ rakva|✅ hotovo ano spravne ok fajka|☑️ hotovo|✔️ fajka ano|❌ nie zle krizik|❎ nie|⚠️ pozor varovanie|⛔ zakaz stop|🚫 zakazane zakaz|❓ otaznik otazka|❗ vykricnik pozor|‼️ vykricniky|💲 dolar peniaze|♻️ recyklacia|🔴 cervena gulicka|🟢 zelena gulicka|🔵 modra gulicka|🟡 zlta gulicka|⚫ cierna|⚪ biela|🆗 ok|🆕 nove|🆒 cool|🆘 sos pomoc|🔞 osemnast 18|🏁 ciel vlajka|🚩 vlajka|🇸🇰 slovensko slovenska vlajka sk|🇨🇿 cesko cesi cz|🇪🇺 eu europa|🇺🇦 ukrajina|🇭🇺 madarsko|🇵🇱 polsko|🇦🇹 rakusko|🇩🇪 nemecko|🇬🇧 anglicko britania|🇺🇸 usa amerika|🇮🇹 taliansko|🇫🇷 francuzsko|🇪🇸 spanielsko|🇭🇷 chorvatsko|🇷🇺 rusko",
		norm: function (t) {
			return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
		},
		find: function (q, max) {
			q = Emo.norm(q).trim();
			if (!q) {
				return [];
			}
			if (!Emo._kw) {
				Emo._kw = Emo.kw.split('|').map(function (l) {
					var i = l.indexOf(' ');
					return [l.slice(0, i), ' ' + Emo.norm(l.slice(i + 1)) + ' '];
				});
			}
			var out = [], seen = {};
			var add = function (v, sc, w, img) {
				if (seen[v] !== undefined) {
					if (sc < out[seen[v]].s) {
						out[seen[v]].s = sc;
					}
					return;
				}
				seen[v] = out.length;
				out.push({ v: v, s: sc, w: w, u: img || '' });
			};
			Emo.list.forEach(function (e) {
				var c = Emo.norm(e.c);
				var at = c.indexOf(q);
				if (at >= 0) {
					add(':' + e.c + ':', at === 0 ? 0.5 : 2, ':' + e.c + ':', e.u);
				}
			});
			Emo._kw.forEach(function (k) {
				var t = k[1];
				var sc = t.indexOf(' ' + q + ' ') >= 0 ? 0 : t.indexOf(' ' + q) >= 0 ? 1 : q.length >= 3 && t.indexOf(q) >= 0 ? 2 : -1;
				if (sc >= 0) {
					if (t.indexOf(' ' + q) === 0) {
						sc -= 0.3; // prvé slovo = hlavný význam
					}
					var m = new RegExp(' (' + q.replace(/[^a-z0-9]/g, '') + '[a-z0-9]*)').exec(t);
					add(k[0], sc, m ? m[1] : t.trim().split(' ')[0]);
				}
			});
			out.sort(function (a, b) {
				return a.s - b.s;
			});
			return out.slice(0, max || 60);
		},
		// návrhy pri písaní :slovo (šípky, Enter/Tab vyberie, Esc zavrie)
		ac: function (ta, host) {
			var box = el('div', 'myc-mention myc-emoac');
			box.style.display = 'none';
			host.appendChild(box);
			var st = { list: [], i: 0, start: -1 };
			var close = function () {
				box.style.display = 'none';
				st.list = [];
				st.start = -1;
			};
			var pick = function (it) {
				var v = ta.value, pos = ta.selectionStart;
				var ev = it.u ? it.v : Emo.tone(it.v);
				ta.value = v.slice(0, st.start) + ev + v.slice(pos);
				var c = st.start + ev.length;
				ta.setSelectionRange(c, c);
				Emo.used(it.v);
				close();
				ta.focus();
				ta.dispatchEvent(new Event('input', { bubbles: true }));
			};
			var draw = function () {
				box.innerHTML = '';
				box.appendChild(el('div', 'myc-mn-h', 'Smajlíky'));
				st.list.forEach(function (it, k) {
					var b = el('button', 'myc-mn' + (k === st.i ? ' on' : ''));
					b.type = 'button';
					if (it.u) {
						var im = document.createElement('img');
						im.src = it.u;
						im.alt = it.v;
						im.className = 'ei';
						b.appendChild(im);
					} else {
						b.appendChild(el('span', 'ei', it.v));
					}
					b.appendChild(el('span', 'myc-mn-t', ':' + it.w.replace(/^:|:$/g, '')));
					b.addEventListener('mousedown', function (ev) {
						ev.preventDefault();
						pick(it);
					});
					box.appendChild(b);
				});
				box.style.display = '';
				var on = box.querySelector('.on');
				if (on && on.scrollIntoView) {
					on.scrollIntoView({ block: 'nearest' });
				}
			};
			ta.addEventListener('input', function () {
				var pos = ta.selectionStart;
				var m = /(^|\s):([a-zA-Z0-9_\u00C0-\u017F]{2,20})$/.exec(ta.value.slice(0, pos));
				if (!m) {
					close();
					return;
				}
				var l = Emo.find(m[2], 8);
				if (!l.length) {
					close();
					return;
				}
				st.start = pos - m[2].length - 1;
				st.list = l;
				st.i = 0;
				draw();
			});
			ta.addEventListener('blur', function () {
				setTimeout(close, 150);
			});
			ta.addEventListener('keydown', function (e) {
				if (!st.list.length || box.style.display === 'none' || e.isComposing) {
					return;
				}
				var k = e.key;
				if (k === 'ArrowDown' || k === 'ArrowUp') {
					st.i = (st.i + (k === 'ArrowDown' ? 1 : st.list.length - 1)) % st.list.length;
					draw();
				} else if ((k === 'Enter' && !e.shiftKey) || k === 'Tab') {
					pick(st.list[st.i]);
				} else if (k === 'Escape') {
					close();
				} else {
					return;
				}
				e.preventDefault();
				e.stopImmediatePropagation();
			}, true);
			return { close: close };
		},
		setList: function (l) {
			Emo.list = l || [];
			Emo.at = Date.now();
			Emo.map = {};
			Emo.list.forEach(function (e) {
				Emo.map[e.c] = e;
			});
		},
		refresh: function () {
			return api('emoji').then(function (d) {
				Emo.setList(d.emoji);
			}).catch(function () {});
		},
		recent: function () {
			try {
				return JSON.parse(localStorage.getItem('myc_emo_recent') || '[]').slice(0, 32);
			} catch (x) {
				return [];
			}
		},
		used: function (v) {
			try {
				var r = Emo.recent().filter(function (x) {
					return x !== v;
				});
				r.unshift(v);
				localStorage.setItem('myc_emo_recent', JSON.stringify(r.slice(0, 32)));
			} catch (x) {}
		},
		// text so smajlíkmi: vlastné :kod: ako obrázok, bežné emoji o niečo väčšie
		text: function (node, s) {
			if (!Emo.reMix) {
				try {
					Emo.reMix = new RegExp(':([a-z0-9_]{2,24}):|((?:\\p{Extended_Pictographic}|\\p{Regional_Indicator}{2})(?:\\uFE0F|\\u200D\\p{Extended_Pictographic}|[\\u{1F3FB}-\\u{1F3FF}]|\\uFE0F?\\u20E3)*)', 'gu');
				} catch (x) {
					Emo.reMix = /:([a-z0-9_]{2,24}):/g;
				}
			}
			var re = Emo.reMix, last = 0, m;
			re.lastIndex = 0;
			while ((m = re.exec(s))) {
				var e = m[1] ? Emo.map[m[1]] : null;
				if (m[1] && !e) {
					continue;
				}
				if (m.index > last) {
					node.appendChild(document.createTextNode(s.slice(last, m.index)));
				}
				if (e) {
					var im = document.createElement('img');
					im.src = e.u;
					im.alt = ':' + e.c + ':';
					im.title = ':' + e.c + ': · ' + e.by;
					im.className = 'myc-emo myc-emoc';
					im.loading = 'lazy';
					node.appendChild(im);
				} else {
					node.appendChild(el('span', 'myc-emo', m[2]));
				}
				last = m.index + m[0].length;
			}
			if (last < s.length) {
				node.appendChild(document.createTextNode(s.slice(last)));
			}
		},
		// správa len zo smajlíkov (najviac 3) sa ukáže veľká
		big: function (x, s) {
			var t = (s || '').trim();
			if (!t || t.length > 60) {
				return;
			}
			var n = x.querySelectorAll('.myc-emo').length;
			var rest = t.replace(Emo.reMix || /$^/, '').replace(/\s+/g, '');
			if (n && n <= 3 && !rest) {
				x.classList.add('myc-emobig');
			}
		},
		insert: function (ta, v) {
			if (typeof ta === 'function') {
				Emo.used(v);
				Emo.close();
				ta(v);
				return;
			}
			var a = ta.selectionStart || 0, b = ta.selectionEnd || 0, val = ta.value;
			var pre = val.slice(0, a);
			var ins = (/^:/.test(v) && pre && !/\s$/.test(pre) ? ' ' : '') + v;
			ta.value = pre + ins + val.slice(b);
			ta.selectionStart = ta.selectionEnd = a + ins.length;
			ta.dispatchEvent(new Event('input'));
			ta.focus();
			Emo.used(v);
		},
		pop: null,
		close: function () {
			if (Emo.pop) {
				Emo.pop.remove();
				Emo.pop = null;
				document.removeEventListener('pointerdown', Emo.out, true);
			}
		},
		out: function (e) {
			if (Emo.pop && !Emo.pop.contains(e.target) && !(Emo.btn && Emo.btn.contains(e.target))) {
				Emo.close();
			}
		},
		// GIF-y a nálepky z KLIPY (0.81.0): hľadanie cez náš server, klik pošle správu s obrázkom hneď
		gifs: function (head, grid, type, ta) {
			head.textContent = '';
			var tr1 = roomById(S.room);
			if (tr1 && tr1.txoMe) {
				grid.appendChild(el('div', 'myc-emoempty', '📝 V tejto miestnosti sú len písané správy – GIF-y a nálepky sú vypnuté.'));
				return;
			}
			var inp = el('input', 'myc-gifq');
			inp.type = 'search';
			inp.placeholder = type === 'stickers' ? 'Hľadať nálepky…' : 'Hľadať GIF…';
			inp.setAttribute('aria-label', inp.placeholder);
			inp.value = Emo.gq || '';
			head.appendChild(inp);
			head.appendChild(el('span', 'myc-klipy', 'Powered by KLIPY'));
			grid.classList.add('myc-gifgrid');
			var page = 1, seq = 0, tmr = 0;
			var more = el('button', 'myc-btn myc-btn2 myc-gifmore', 'Ďalšie');
			more.type = 'button';
			var load = function (reset) {
				var my = ++seq;
				if (reset) {
					page = 1;
					grid.innerHTML = '';
					grid.appendChild(el('div', 'myc-emoempty', 'Načítavam…'));
				}
				more.disabled = true;
				api('gifs?type=' + type + '&page=' + page + '&q=' + encodeURIComponent(inp.value.trim())).then(function (d) {
					if (my !== seq) {
						return;
					}
					if (reset) {
						grid.innerHTML = '';
					}
					more.remove();
					(d.items || []).forEach(function (it) {
						var b = el('button', 'myc-gift' + (type === 'stickers' ? ' stk' : ''));
						b.type = 'button';
						b.title = it.title || 'Poslať';
						var im = document.createElement('img');
						im.src = it.prev;
						im.alt = it.title || 'GIF';
						im.loading = 'lazy';
						b.appendChild(im);
						b.addEventListener('click', function () {
							Emo.close();
							Emo.sendUrl(ta, it.url);
						});
						grid.appendChild(b);
					});
					if (!grid.children.length) {
						grid.appendChild(el('div', 'myc-emoempty', 'Nič sa nenašlo.'));
					}
					if (d.more) {
						more.disabled = false;
						grid.appendChild(more);
					}
				}, function (e) {
					if (my === seq) {
						grid.innerHTML = '';
						grid.appendChild(el('div', 'myc-emoempty', e.message));
					}
				});
			};
			more.addEventListener('click', function () {
				page++;
				load(false);
			});
			inp.addEventListener('input', function () {
				Emo.gq = inp.value;
				clearTimeout(tmr);
				tmr = setTimeout(function () {
					load(true);
				}, 350);
			});
			load(true);
			setTimeout(function () {
				if (window.matchMedia('(pointer: fine)').matches) {
					inp.focus();
				}
			}, 30);
		},
		// pošle adresu GIF-u ako samostatnú správu; rozpísaný text v poli ostane
		sendUrl: function (ta, url) {
			var keep = ta.value;
			ta.value = url;
			try {
				ta.form.requestSubmit();
			} catch (e) {
				ta.form.dispatchEvent(new Event('submit', { cancelable: true }));
			}
			ta.value = keep;
			ta.dispatchEvent(new Event('input', { bubbles: true }));
		},
		open: function (btn, ta) {
			if (Emo.pop) {
				Emo.close();
				return;
			}
			Emo.btn = btn;
			var p = el('div', 'myc-emopop');
			var tabs = el('div', 'myc-emotabs');
			var grid = el('div', 'myc-emogrid');
			var head = el('div', 'myc-emohead');
			if (typeof ta === 'function') {
				var q = el('div', 'myc-emoquick');
				quickRx().forEach(function (v) {
					var b = el('button', '', v);
					b.type = 'button';
					b.addEventListener('click', function () {
						Emo.insert(ta, v);
					});
					q.appendChild(b);
				});
				p.appendChild(q);
			}
			// 0.99.7: hľadanie smajlíkov po slovensky
			var sq = el('input', 'myc-emosearch');
			sq.type = 'search';
			sq.placeholder = '🔍 Hľadať smajlík (srdce, pivo, smiech…)';
			sq.setAttribute('aria-label', 'Hľadať smajlík');
			p.appendChild(sq);
			// 1.0.0: odtieň pleti (ruky, ľudia) – pamätá sa pri účte
			if (S.me && !S.me.guest) {
				var tw = el('div', 'myc-emotone');
				tw.title = 'Odtieň pleti pre ruky a ľudí';
				[['', '✋'], ['1f3fb', '✋🏻'], ['1f3fc', '✋🏼'], ['1f3fd', '✋🏽'], ['1f3fe', '✋🏾'], ['1f3ff', '✋🏿']].forEach(function (o) {
					var tb = el('button', (myPrefs().emo_tone || '') === o[0] ? 'on' : '', o[1]);
					tb.type = 'button';
					tb.addEventListener('click', function () {
						var pp = myPrefs();
						pp.emo_tone = o[0];
						api('prefs', { method: 'POST', body: { emo_tone: o[0] } }).catch(function () {});
						Array.prototype.forEach.call(tw.children, function (x) {
							x.classList.toggle('on', x === tb);
						});
						if (sq.value.trim()) {
							sq.dispatchEvent(new Event('input'));
						} else {
							show(curTab || 'rec');
						}
					});
					tw.appendChild(tb);
				});
				p.appendChild(tw);
			}
			p.appendChild(tabs);
			p.appendChild(head);
			p.appendChild(grid);
			var curTab = null;
			sq.addEventListener('input', function () {
				var q = sq.value.trim();
				if (!q) {
					show(curTab || 'rec');
					return;
				}
				grid.innerHTML = '';
				grid.classList.remove('myc-gifgrid');
				var l = Emo.find(q, 80);
				head.textContent = l.length ? 'Nájdené: ' + l.length : 'Nič sa nenašlo – skús iné slovo';
				l.forEach(function (it) {
					grid.appendChild(tile(it.v, it.u, it.v + ' · ' + it.w));
				});
			});
			sq.addEventListener('keydown', function (e) {
				e.stopPropagation();
				if (e.key === 'Enter') {
					e.preventDefault();
					var f1 = grid.querySelector('.myc-emot');
					if (f1) {
						f1.click();
					}
				} else if (e.key === 'Escape') {
					Emo.close();
				}
			});
			var tile = function (v, img, title) {
				var b = el('button', 'myc-emot' + (img ? ' c' : ''));
				b.type = 'button';
				b.title = title || v;
				if (img) {
					var im = document.createElement('img');
					im.src = img;
					im.alt = v;
					im.loading = 'lazy';
					b.appendChild(im);
				} else {
					v = Emo.tone(v); // odtieň pleti
					b.textContent = v;
				}
				b.addEventListener('click', function () {
					Emo.insert(ta, v);
				});
				return b;
			};
			var show = function (k) {
				curTab = k;
				Array.prototype.forEach.call(tabs.children, function (t) {
					t.classList.toggle('on', t.dataset.k === k);
				});
				grid.innerHTML = '';
				head.textContent = '';
				grid.classList.remove('myc-gifgrid');
				if (k === 'own') {
					head.textContent = 'Vlastné smajlíky (' + Emo.list.length + ') – v správe ako :názov:';
					if (S.me && !S.me.guest) {
						var mk = elH('button', 'myc-emot myc-emomk', '<b>+</b><small>Vyrobiť</small>');
						mk.type = 'button';
						mk.title = 'Výrobňa smajlíkov: poskladaj si vlastného alebo nahraj obrázok';
						mk.addEventListener('click', function () {
							Emo.close();
							Emo.maker(ta);
						});
						grid.appendChild(mk);
					}
					Emo.list.forEach(function (e) {
						var t = tile(':' + e.c + ':', e.u, ':' + e.c + ': · vyrobil ' + e.by);
						if (e.mine || (S.me && S.me.admin)) {
							var x = el('span', 'del', '×');
							x.title = 'Zmazať smajlíka :' + e.c + ':';
							x.addEventListener('click', function (ev) {
								ev.stopPropagation();
								if (x.dataset.sure !== '1') {
									x.dataset.sure = '1';
									x.textContent = 'zmazať?';
									x.classList.add('sure');
									return;
								}
								api('emoji/' + e.id, { method: 'DELETE' }).then(function (d) {
									Emo.setList(d.emoji);
									show('own');
								}, function (er) {
									toast(er.message);
								});
							});
							t.appendChild(x);
						}
						grid.appendChild(t);
					});
					if (!Emo.list.length) {
						grid.appendChild(el('div', 'myc-emoempty', S.me && !S.me.guest ? 'Zatiaľ žiadne. Vyrob prvého!' : 'Zatiaľ žiadne. Vyrábať môžu prihlásení.'));
					}
					return;
				}
				if (k === 'rec') {
					head.textContent = 'Naposledy použité';
					var r = Emo.recent();
					r.forEach(function (v) {
						var cm = /^:([a-z0-9_]+):$/.exec(v);
						if (cm) {
							if (Emo.map[cm[1]]) {
								grid.appendChild(tile(v, Emo.map[cm[1]].u));
							}
						} else {
							grid.appendChild(tile(v));
						}
					});
					if (!r.length) {
						grid.appendChild(el('div', 'myc-emoempty', 'Tu budú smajlíky, ktoré použiješ.'));
					}
					return;
				}
				if (k === 'gif' || k === 'stk') {
					Emo.gifs(head, grid, k === 'stk' ? 'stickers' : 'gifs', ta);
					return;
				}
				var c = Emo.cats[+k];
				head.textContent = c[1];
				c[2].split(' ').forEach(function (v) {
					grid.appendChild(tile(v));
				});
			};
			var gifT = C.gifs && S.me && !S.me.guest && ta && ta.form ? [['gif', 'GIF', 'GIF-y (KLIPY)'], ['stk', '🏷️', 'Nálepky (KLIPY)']] : [];
			[['rec', '🕘', 'Naposledy použité'], ['own', '⭐', 'Vlastné smajlíky']].concat(gifT, Emo.cats.map(function (c, i) {
				return [String(i), c[0], c[1]];
			})).forEach(function (t) {
				var b = el('button', '', t[1]);
				b.type = 'button';
				b.title = t[2];
				b.dataset.k = t[0];
				b.addEventListener('click', function () {
					show(t[0]);
				});
				tabs.appendChild(b);
			});
			if (S.me && !S.me.guest) {
				var mkb = el('button', 'myc-emomkb', '✏️ Vyrobiť vlastného smajlíka');
				mkb.type = 'button';
				mkb.title = 'Výrobňa: poskladaj si smajlíka z častí alebo ho urob z obrázka';
				mkb.addEventListener('click', function () {
					Emo.close();
					Emo.maker(ta);
				});
				p.appendChild(mkb);
			}
			document.body.appendChild(p);
			var rc = btn.getBoundingClientRect();
			var w = Math.min(420, window.innerWidth - 16);
			p.style.width = w + 'px';
			p.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, rc.right - w)) + 'px';
			p.style.bottom = (window.innerHeight - rc.top + 8) + 'px';
			Emo.pop = p;
			document.addEventListener('pointerdown', Emo.out, true);
			show(Emo.recent().length ? 'rec' : '0');
			if (window.matchMedia && matchMedia('(pointer: fine)').matches) {
				setTimeout(function () {
					sq.focus(); // na počítači hneď píš, čo hľadáš
				}, 30);
			}
			if (Date.now() - Emo.at > 60000) {
				Emo.refresh().then(function () {
					var on = tabs.querySelector('.on');
					if (Emo.pop === p && on && on.dataset.k === 'own') {
						show('own');
					}
				});
			}
		},
		// ------------------------------------------------ Výrobňa: skladačka z častí alebo vlastný obrázok
		P: {
			shape: { kruh: '<circle cx="50" cy="50" r="45" fill="{c}" stroke="#0004" stroke-width="2.5"/>', stvorec: '<rect x="6" y="6" width="88" height="88" rx="24" fill="{c}" stroke="#0004" stroke-width="2.5"/>', vajce: '<ellipse cx="50" cy="52" rx="40" ry="46" fill="{c}" stroke="#0004" stroke-width="2.5"/>', srdce: '<path d="M50 90 C14 66 4 46 12 28 C20 10 42 10 50 28 C58 10 80 10 88 28 C96 46 86 66 50 90Z" fill="{c}" stroke="#0004" stroke-width="2.5"/>', mrak: '<path d="M26 82 C10 82 4 66 14 56 C8 40 24 26 38 32 C42 16 66 14 72 30 C88 28 98 46 88 58 C96 70 86 84 72 82Z" fill="{c}" stroke="#0004" stroke-width="2.5"/>' },
			colors: ['#ffcc33', '#ffb02e', '#ff8a3d', '#ff5a5f', '#ff7eb6', '#c084fc', '#60a5fa', '#34d399', '#a3e635', '#f5d0a9', '#c68642', '#8d5524', '#9ca3af', '#ffffff', '#1f2937'],
			eyes: { bodky: '<circle cx="36" cy="42" r="5" fill="#222"/><circle cx="64" cy="42" r="5" fill="#222"/>', ovaly: '<ellipse cx="36" cy="40" rx="5.5" ry="8" fill="#222"/><ellipse cx="64" cy="40" rx="5.5" ry="8" fill="#222"/><circle cx="38" cy="37" r="2" fill="#fff"/><circle cx="66" cy="37" r="2" fill="#fff"/>', velke: '<circle cx="35" cy="41" r="11" fill="#fff" stroke="#222" stroke-width="2"/><circle cx="65" cy="41" r="11" fill="#fff" stroke="#222" stroke-width="2"/><circle cx="37" cy="43" r="5" fill="#222"/><circle cx="67" cy="43" r="5" fill="#222"/>', stastne: '<path d="M28 44 Q36 34 44 44" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/><path d="M56 44 Q64 34 72 44" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/>', zmurk: '<ellipse cx="36" cy="40" rx="5.5" ry="8" fill="#222"/><path d="M56 42 Q64 36 72 42" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/>', zatvorene: '<path d="M28 40 Q36 48 44 40" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/><path d="M56 40 Q64 48 72 40" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/>', srdiecka: '<path d="M36 50 C26 43 26 34 31 33 C34 32 36 35 36 37 C36 35 38 32 41 33 C46 34 46 43 36 50Z" fill="#e3182b"/><path d="M64 50 C54 43 54 34 59 33 C62 32 64 35 64 37 C64 35 66 32 69 33 C74 34 74 43 64 50Z" fill="#e3182b"/>', hviezdy: '<path d="M36 31 L39 38 L46 38 L40.5 42.5 L42.5 50 L36 45.5 L29.5 50 L31.5 42.5 L26 38 L33 38Z" fill="#facc15" stroke="#a16207"/><path d="M64 31 L67 38 L74 38 L68.5 42.5 L70.5 50 L64 45.5 L57.5 50 L59.5 42.5 L54 38 L61 38Z" fill="#facc15" stroke="#a16207"/>', krizik: '<path d="M30 35 L42 47 M42 35 L30 47 M58 35 L70 47 M70 35 L58 47" stroke="#222" stroke-width="4" stroke-linecap="round"/>', spiral: '<path d="M36 41 m-1 0 a1 1 0 1 1 2 0 a3 3 0 1 1 -5 -1 a5 5 0 1 1 9 2 a7 7 0 1 1 -12 -3" fill="none" stroke="#222" stroke-width="2.2"/><path d="M64 41 m-1 0 a1 1 0 1 1 2 0 a3 3 0 1 1 -5 -1 a5 5 0 1 1 9 2 a7 7 0 1 1 -12 -3" fill="none" stroke="#222" stroke-width="2.2"/>' },
			brows: { ziadne: '', rovne: '<path d="M28 28 L44 27 M56 27 L72 28" stroke="#222" stroke-width="3.5" stroke-linecap="round"/>', nahnevane: '<path d="M27 25 L44 32 M56 32 L73 25" stroke="#222" stroke-width="4" stroke-linecap="round"/>', smutne: '<path d="M28 32 L44 25 M56 25 L72 32" stroke="#222" stroke-width="3.5" stroke-linecap="round"/>', zdvihnute: '<path d="M27 27 Q36 18 45 26 M55 26 Q64 18 73 27" fill="none" stroke="#222" stroke-width="3.5" stroke-linecap="round"/>' },
			mouth: { usmev: '<path d="M32 62 Q50 78 68 62" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/>', smiech: '<path d="M28 58 Q50 60 72 58 Q68 82 50 82 Q32 82 28 58Z" fill="#7a1d1d" stroke="#222" stroke-width="3" stroke-linejoin="round"/><path d="M31 59 Q50 61 69 59 L67 65 Q50 67 33 65Z" fill="#fff"/><path d="M40 77 Q50 72 60 77 Q55 81 50 81 Q45 81 40 77Z" fill="#ff6b81"/>', zuby: '<rect x="30" y="58" width="40" height="16" rx="8" fill="#fff" stroke="#222" stroke-width="3"/><path d="M30 66 H70 M40 58 V74 M50 58 V74 M60 58 V74" stroke="#222" stroke-width="1.6"/>', rovno: '<path d="M34 66 H66" stroke="#222" stroke-width="4" stroke-linecap="round"/>', smutok: '<path d="M32 72 Q50 58 68 72" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/>', wow: '<ellipse cx="50" cy="68" rx="8" ry="10" fill="#5b1414" stroke="#222" stroke-width="3"/>', jazyk: '<path d="M32 62 Q50 74 68 62" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/><path d="M44 68 Q44 82 51 82 Q58 82 58 67" fill="#ff6b81" stroke="#222" stroke-width="2.5"/>', usmesok: '<path d="M38 66 Q54 70 66 60" fill="none" stroke="#222" stroke-width="4" stroke-linecap="round"/>', pusa: '<path d="M46 60 Q56 63 48 67 Q56 70 46 74" fill="none" stroke="#222" stroke-width="3.5" stroke-linecap="round"/>', vlnka: '<path d="M32 68 Q38 62 44 68 Q50 74 56 68 Q62 62 68 68" fill="none" stroke="#222" stroke-width="3.5" stroke-linecap="round"/>' },
			extra: { nic: '', lica: '<ellipse cx="25" cy="58" rx="8" ry="5" fill="#ff5a7a" opacity=".55"/><ellipse cx="75" cy="58" rx="8" ry="5" fill="#ff5a7a" opacity=".55"/>', slza: '<path d="M70 50 Q64 60 64 64 A6 6 0 0 0 76 64 Q76 60 70 50Z" fill="#60a5fa" stroke="#1d4ed8" stroke-width="1"/>', pot: '<path d="M82 22 Q76 32 76 36 A6 6 0 0 0 88 36 Q88 32 82 22Z" fill="#7dd3fc" stroke="#0369a1" stroke-width="1"/>', okuliare: '<circle cx="36" cy="42" r="12" fill="#fff3" stroke="#222" stroke-width="3"/><circle cx="64" cy="42" r="12" fill="#fff3" stroke="#222" stroke-width="3"/><path d="M48 42 H52 M24 40 L8 36 M76 40 L92 36" stroke="#222" stroke-width="3"/>', slnecne: '<path d="M20 34 H80 L77 40 Q74 52 62 52 Q53 52 52 42 H48 Q47 52 38 52 Q26 52 23 40Z" fill="#111" stroke="#111" stroke-width="2"/><path d="M28 38 L34 38" stroke="#fff8" stroke-width="2"/>', koruna: '<path d="M26 18 L32 2 L42 14 L50 0 L58 14 L68 2 L74 18Z" fill="#facc15" stroke="#a16207" stroke-width="2" stroke-linejoin="round"/>', ciapka: '<path d="M14 30 Q50 -10 86 30 Z" fill="#e3182b" stroke="#7f1d1d" stroke-width="2"/><path d="M8 30 H92" stroke="#7f1d1d" stroke-width="5" stroke-linecap="round"/>', parta: '<path d="M38 18 L52 -6 L64 18Z" fill="#a855f7" stroke="#581c87" stroke-width="2"/><circle cx="52" cy="-4" r="4" fill="#facc15"/>', fuzy: '<path d="M50 58 Q40 52 30 58 Q36 64 50 60 Q64 64 70 58 Q60 52 50 58Z" fill="#3b2314"/>', rozky: '<path d="M18 22 Q10 6 22 4 Q22 14 30 18Z M82 22 Q90 6 78 4 Q78 14 70 18Z" fill="#dc2626" stroke="#7f1d1d" stroke-width="2"/>', svatoziar: '<ellipse cx="50" cy="4" rx="26" ry="6" fill="none" stroke="#facc15" stroke-width="4"/>', srdce: '<path d="M86 14 C78 8 78 2 82 1 C84 0 86 2 86 3 C86 2 88 0 90 1 C94 2 94 8 86 14Z" fill="#e3182b"/><path d="M12 22 C6 18 6 13 9 12 C11 11 12 13 12 14 C12 13 13 11 15 12 C18 13 18 18 12 22Z" fill="#e3182b"/>' }
		},
		svg: function (o) {
			var P = Emo.P;
			return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -10 112 112" width="160" height="160">' + P.shape[o.shape].replace('{c}', o.color) + P.extra[o.extra2 === 'lica' ? 'lica' : 'nic'] + P.brows[o.brows] + P.eyes[o.eyes] + P.mouth[o.mouth] + (o.extra2 === 'lica' ? '' : P.extra[o.extra2]) + P.extra[o.extra] + '</svg>';
		},
		maker: function (ta) {
			var P = Emo.P;
			var o = { shape: 'kruh', color: '#ffcc33', eyes: 'ovaly', brows: 'ziadne', mouth: 'usmev', extra: 'nic', extra2: 'nic' };
			var mode = 'parts', img = null, zoom = 1, ox = 0, oy = 0, round = true;
			var ov = el('div', 'myc-emomk-ov');
			var box = el('div', 'myc-emomk-box');
			ov.appendChild(box);
			box.innerHTML = '<div class="h"><b>Výrobňa smajlíkov</b><button type="button" class="x" title="Zavrieť">×</button></div><div class="sw"><button type="button" data-m="parts" class="on">🧩 Skladačka</button><button type="button" data-m="img">🖼️ Vlastný obrázok</button></div><div class="body"><div class="prev"><canvas width="160" height="160"></canvas><div class="sizes"><span class="s1"></span><span class="s2"></span></div></div><div class="opts"></div></div><div class="f"><label>Názov <span>:</span><input type="text" maxlength="24" placeholder="moj_usmev"><span>:</span></label><button type="button" class="save">Uložiť smajlíka</button></div><div class="err"></div>';
			document.body.appendChild(ov);
			var cv = box.querySelector('canvas'), cx = cv.getContext('2d'), opts = box.querySelector('.opts'), name = box.querySelector('input'), err = box.querySelector('.err');
			var close = function () {
				ov.remove();
				document.removeEventListener('keydown', esc);
			};
			var esc = function (e) {
				if (e.key === 'Escape') {
					close();
				}
			};
			document.addEventListener('keydown', esc);
			box.querySelector('.x').addEventListener('click', close);
			ov.addEventListener('pointerdown', function (e) {
				if (e.target === ov) {
					close();
				}
			});
			var mini = function () {
				var u = cv.toDataURL('image/png');
				box.querySelector('.s1').style.backgroundImage = 'url(' + u + ')';
				box.querySelector('.s2').style.backgroundImage = 'url(' + u + ')';
			};
			var draw = function () {
				cx.clearRect(0, 0, 160, 160);
				if (mode === 'parts') {
					var im = new Image();
					im.onload = function () {
						cx.clearRect(0, 0, 160, 160);
						cx.drawImage(im, 0, 0, 160, 160);
						mini();
					};
					im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(Emo.svg(o));
					return;
				}
				if (!img) {
					mini();
					return;
				}
				cx.save();
				if (round) {
					cx.beginPath();
					cx.arc(80, 80, 80, 0, Math.PI * 2);
					cx.clip();
				}
				var s = Math.max(160 / img.width, 160 / img.height) * zoom;
				cx.drawImage(img, 80 - img.width * s / 2 + ox, 80 - img.height * s / 2 + oy, img.width * s, img.height * s);
				cx.restore();
				mini();
			};
			var row = function (label, key, items, render) {
				var r = el('div', 'row');
				r.appendChild(el('div', 'l', label));
				var g = el('div', 'g');
				items.forEach(function (k) {
					var b = el('button', 'opt' + (o[key] === k ? ' on' : ''));
					b.type = 'button';
					b.title = k;
					b.innerHTML = render(k);
					b.addEventListener('click', function () {
						o[key] = k;
						Array.prototype.forEach.call(g.children, function (c) {
							c.classList.toggle('on', c === b);
						});
						if (key === 'color' || key === 'shape') {
							parts();
						}
						draw();
					});
					g.appendChild(b);
				});
				r.appendChild(g);
				opts.appendChild(r);
			};
			var thumb = function (inner) {
				return '<svg viewBox="-6 -10 112 112" width="34" height="34">' + inner + '</svg>';
			};
			var face = function () {
				return P.shape[o.shape].replace('{c}', o.color);
			};
			var parts = function () {
				opts.innerHTML = '';
				row('Tvar', 'shape', Object.keys(P.shape), function (k) {
					return thumb(P.shape[k].replace('{c}', o.color));
				});
				row('Farba', 'color', P.colors, function (k) {
					return '<i style="background:' + k + '"></i>';
				});
				row('Oči', 'eyes', Object.keys(P.eyes), function (k) {
					return thumb(face() + P.eyes[k]);
				});
				row('Obočie', 'brows', Object.keys(P.brows), function (k) {
					return thumb(face() + P.brows[k] + P.eyes.bodky);
				});
				row('Ústa', 'mouth', Object.keys(P.mouth), function (k) {
					return thumb(face() + P.mouth[k]);
				});
				row('Na hlave a okolo', 'extra', ['nic', 'koruna', 'ciapka', 'parta', 'rozky', 'svatoziar', 'srdce', 'pot'], function (k) {
					return thumb(face() + P.extra[k]);
				});
				row('Na tvári', 'extra2', ['nic', 'lica', 'slza', 'okuliare', 'slnecne', 'fuzy'], function (k) {
					return thumb(face() + P.eyes.bodky + P.extra[k]);
				});
			};
			var imgOpts = function () {
				opts.innerHTML = '<div class="row"><label class="up">📁 Vybrať obrázok<input type="file" accept="image/*" hidden></label><span class="hint">Obrázok môžeš posúvať myšou alebo prstom.</span></div><div class="row"><div class="l">Priblíženie</div><input type="range" min="1" max="4" step="0.05" value="' + zoom + '"></div><div class="row"><label class="ck"><input type="checkbox"' + (round ? ' checked' : '') + '> Orezať do kruhu</label></div>';
				opts.querySelector('input[type=file]').addEventListener('change', function () {
					var fl = this.files[0];
					if (!fl) {
						return;
					}
					var u = URL.createObjectURL(fl);
					var im = new Image();
					im.onload = function () {
						img = im;
						zoom = 1;
						ox = oy = 0;
						opts.querySelector('input[type=range]').value = 1;
						draw();
						if (!name.value) {
							name.value = (fl.name || '').replace(/\.[a-z0-9]+$/i, '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);
						}
					};
					im.onerror = function () {
						err.textContent = 'Tento obrázok sa nedá otvoriť.';
					};
					im.src = u;
				});
				opts.querySelector('input[type=range]').addEventListener('input', function () {
					zoom = +this.value;
					draw();
				});
				opts.querySelector('input[type=checkbox]').addEventListener('change', function () {
					round = this.checked;
					draw();
				});
			};
			var drag = null;
			cv.addEventListener('pointerdown', function (e) {
				if (mode === 'img' && img) {
					drag = { x: e.clientX - ox, y: e.clientY - oy };
					cv.setPointerCapture(e.pointerId);
				}
			});
			cv.addEventListener('pointermove', function (e) {
				if (drag) {
					ox = e.clientX - drag.x;
					oy = e.clientY - drag.y;
					draw();
				}
			});
			cv.addEventListener('pointerup', function () {
				drag = null;
			});
			Array.prototype.forEach.call(box.querySelectorAll('.sw button'), function (b) {
				b.addEventListener('click', function () {
					mode = b.dataset.m;
					Array.prototype.forEach.call(box.querySelectorAll('.sw button'), function (c) {
						c.classList.toggle('on', c === b);
					});
					cv.classList.toggle('drag', mode === 'img');
					if (mode === 'parts') {
						parts();
					} else {
						imgOpts();
					}
					draw();
				});
			});
			box.querySelector('.save').addEventListener('click', function () {
				var sv = this;
				err.textContent = '';
				var code = name.value.trim().replace(/^:|:$/g, '');
				if (!/^[a-z0-9_]{2,24}$/i.test(code)) {
					err.textContent = 'Názov: 2 až 24 znakov – písmená bez diakritiky, číslice alebo _ (napr. moj_usmev).';
					name.focus();
					return;
				}
				if (mode === 'img' && !img) {
					err.textContent = 'Najprv vyber obrázok.';
					return;
				}
				sv.disabled = true;
				api('emoji', { method: 'POST', body: { code: code.toLowerCase(), png: cv.toDataURL('image/png') } }).then(function (d) {
					Emo.setList(d.emoji);
					close();
					toast('Smajlík :' + d.code + ': je hotový, môžu ho používať všetci.');
					if (typeof ta === 'function' || (ta && ta.isConnected)) {
						Emo.insert(ta, ':' + d.code + ':');
					}
				}, function (er) {
					err.textContent = er.message;
					sv.disabled = false;
				});
			});
			parts();
			draw();
			name.focus();
		}
	};
	Emo.setList(Emo.list);
	// hlasové správy: nahrávka z mikrofónu (s potlačením šumu podľa nastavení), odošle sa ako príloha
	var Voice = {
		max: 300,
		start: function (ta) {
			if (Voice.rec) {
				return;
			}
			var room0 = S.room;
			var bar = el('div', 'myc-vbar');
			var dot = el('span', 'dot');
			var tm = el('b', '', '0:00');
			var lv = el('span', 'lv');
			var lvi = el('i');
			lv.appendChild(lvi);
			var cx = el('button', 'myc-btn myc-btn2', '✕ Zrušiť');
			var ok = el('button', 'myc-btn', '➤ Poslať');
			cx.type = ok.type = 'button';
			bar.appendChild(dot);
			bar.appendChild(tm);
			bar.appendChild(lv);
			bar.appendChild(cx);
			bar.appendChild(ok);
			var form = foot.querySelector('.myc-form');
			foot.insertBefore(bar, form || foot.firstChild);
			Voice.rec = true;
			var st = null, mr = null, chunks = [], t0 = 0, tick = 0, ac = null, raf = 0, send = false;
			var end = function () {
				clearInterval(tick);
				cancelAnimationFrame(raf);
				if (ac) {
					ac.close().catch(function () {});
				}
				if (st) {
					st.getTracks().forEach(function (t) {
						t.stop();
					});
				}
				bar.remove();
				Voice.rec = false;
			};
			cx.addEventListener('click', function () {
				send = false;
				if (mr && mr.state !== 'inactive') {
					mr.stop();
				} else {
					end();
				}
			});
			ok.addEventListener('click', function () {
				send = true;
				if (mr && mr.state !== 'inactive') {
					mr.stop();
				}
			});
			Dev.md.getUserMedia({ audio: Dev.audio() }).then(function (s) {
				st = s;
				var types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
				var mt = types.filter(function (t) {
					return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t);
				})[0] || '';
				mr = new MediaRecorder(s, mt ? { mimeType: mt, audioBitsPerSecond: 32000 } : undefined);
				mr.ondataavailable = function (e) {
					if (e.data && e.data.size) {
						chunks.push(e.data);
					}
				};
				mr.onstop = function () {
					var sec = Math.max(1, Math.round((Date.now() - t0) / 1000));
					end();
					if (!send || !chunks.length) {
						return;
					}
					if (sec < 1) {
						toast('Nahrávka je príliš krátka.');
						return;
					}
					var type = (mr.mimeType || 'audio/webm').split(';')[0];
					var ext = /mp4/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm';
					var file = new File(chunks, 'hlasova-sprava-' + sec + 's.' + ext, { type: type });
					if (S.room !== room0) {
						toast('Hlasová správa sa neposlala, prepol si miestnosť.');
						return;
					}
					Upl.send([file], null);
				};
				mr.start(1000);
				t0 = Date.now();
				tick = setInterval(function () {
					var s2 = Math.floor((Date.now() - t0) / 1000);
					tm.textContent = Math.floor(s2 / 60) + ':' + ('0' + (s2 % 60)).slice(-2);
					if (s2 >= Voice.max) {
						send = true;
						mr.stop();
						toast('Najdlhšia hlasová správa je 5 minút, posiela sa.');
					}
				}, 250);
				// pásik hlasitosti počas nahrávania
				try {
					var AC = window.AudioContext || window.webkitAudioContext;
					ac = new AC();
					var an = ac.createAnalyser();
					an.fftSize = 256;
					ac.createMediaStreamSource(s).connect(an);
					var buf = new Uint8Array(an.fftSize);
					var loop = function () {
						an.getByteTimeDomainData(buf);
						var m = 0;
						for (var i = 0; i < buf.length; i++) {
							m = Math.max(m, Math.abs(buf[i] - 128));
						}
						lvi.style.width = Math.min(100, Math.round(m / 128 * 160)) + '%';
						raf = requestAnimationFrame(loop);
					};
					loop();
				} catch (e) {}
			}, function (er) {
				end();
				toast(er && er.name === 'NotAllowedError' ? 'Prehliadač nepovolil mikrofón. Povoľ ho v nastaveniach stránky (zámok vedľa adresy).' : 'Mikrofón sa nespustil: ' + (er && er.message ? er.message : er));
			});
		}
	};
	// vlnovka hlasu: kým sa zvuk nenačíta, tvar podľa adresy; potom skutočné úrovne (dekódované raz, uložené v pamäti)
	var Wave = {
		N: 160,
		cache: {},
		fake: function (url) {
			var h = 0, out = [];
			for (var i = 0; i < url.length; i++) {
				h = (h * 31 + url.charCodeAt(i)) | 0;
			}
			for (var j = 0; j < Wave.N; j++) {
				h = (h * 1103515245 + 12345) | 0;
				var v = ((h >>> 16) & 255) / 255;
				out.push(0.25 + 0.75 * v * Math.sin(Math.PI * (j + 0.5) / Wave.N));
			}
			return out;
		},
		real: function (url, cb) {
			if (Wave.cache[url]) {
				return cb(Wave.cache[url]);
			}
			var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
			if (!OAC || !window.fetch) {
				return;
			}
			fetch(url, { credentials: 'same-origin' }).then(function (r) {
				return r.ok ? r.arrayBuffer() : Promise.reject();
			}).then(function (buf) {
				if (buf.byteLength > 6 * 1048576) {
					return Promise.reject();
				}
				var ac = new OAC(1, 44100, 44100);
				return new Promise(function (ok, no) {
					var pr = ac.decodeAudioData(buf, ok, no);
					if (pr && pr.then) {
						pr.then(ok, no);
					}
				});
			}).then(function (ab) {
				var d = ab.getChannelData(0), step = Math.max(1, Math.floor(d.length / Wave.N)), out = [], mx = 0;
				for (var i = 0; i < Wave.N; i++) {
					var sum = 0, n = 0;
					for (var k = i * step; k < Math.min(d.length, (i + 1) * step); k += 16) {
						sum += d[k] * d[k];
						n++;
					}
					var v = n ? Math.sqrt(sum / n) : 0;
					out.push(v);
					mx = Math.max(mx, v);
				}
				out = out.map(function (v) {
					return mx ? Math.max(0.12, v / mx) : 0.12;
				});
				Wave.cache[url] = out;
				cb(out);
			}).catch(function () {});
		},
		io: null,
		watch: function (w, url, draw) {
			if (Saver.on()) {
				return;
			}
			if (!('IntersectionObserver' in window)) {
				return Wave.real(url, draw);
			}
			if (!Wave.io) {
				Wave.io = new IntersectionObserver(function (es) {
					es.forEach(function (e) {
						if (e.isIntersecting) {
							Wave.io.unobserve(e.target);
							e.target._wv && e.target._wv();
						}
					});
				}, { rootMargin: '200px' });
			}
			w._wv = function () {
				Wave.real(url, draw);
			};
			Wave.io.observe(w);
		}
	};
	// prehrávač hlasu (vlnovka): ▶/⏸, vlna – odohraná časť sa zafarbí, klik do vlny pretočí, čas a rýchlosť 1× / 1,5× / 2×
	// video v správe (0.70.0): vlastný prehrávač v štýle Hedlajner – rýchlosť 0,25–2×, ±10 s, hlasitosť (pamätá sa),
	// náhľad času nad priebehom, opakovanie, obraz v obraze, celá obrazovka, klávesy ako YouTube (keď má prehrávač fokus),
	// na dotyk: ťuk = ovládanie, dvojťuk vľavo/vpravo = ∓10 s, podržanie = 2×
	var VP_IC = {
		play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
		pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
		back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><text x="12.5" y="15.5" font-size="7" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text></svg>',
		fwd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/><text x="11.5" y="15.5" font-size="7" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text></svg>',
		vol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path class="w1" d="M16 9a4 4 0 0 1 0 6"/><path class="w2" d="M18.5 6.5a8 8 0 0 1 0 11"/><path class="x" d="M16 9l5 6M21 9l-5 6"/></svg>',
		pip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/></svg>',
		fs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
		fsx: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
		loop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>',
		dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>'
	};
	var VP_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
	var vpTime = function (s) {
		s = Math.max(0, Math.floor(s || 0));
		var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
		return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x;
	};
	var vpRate = function (r) {
		return r === 1 ? '1×' : String(r).replace('.', ',') + '×';
	};
	// opt (0.75.5): poster – náhľad; resolve(done) – adresa videa sa zistí až pri prvom prehratí (video z Hedlajner NAS)
	var videoPlayer = function (url, opt) {
		opt = opt || {};
		var w = el('div', 'myc-vp paused');
		w.tabIndex = 0;
		w.setAttribute('role', 'group');
		w.setAttribute('aria-label', 'Video – medzerník prehrá, šípky posúvajú');
		var v = document.createElement('video');
		v.className = 'myc-vidmsg';
		v.preload = Saver.on() ? 'none' : 'metadata';
		v.playsInline = true;
		if (url) {
			v.src = url;
		}
		if (opt.poster) {
			v.poster = opt.poster;
		}
		var vol = parseFloat(store.get('vp_vol'));
		v.volume = isNaN(vol) ? 1 : Math.min(1, Math.max(0, vol));
		v.muted = store.get('vp_muted') === '1';
		w.appendChild(v);
		var btn = function (cls, label, html) {
			var b = el('button', 'myc-vp-b ' + cls);
			b.type = 'button';
			b.setAttribute('aria-label', label);
			b.title = label;
			b.innerHTML = html;
			return b;
		};
		var big = btn('myc-vp-big', 'Prehrať', VP_IC.play);
		w.appendChild(big);
		var flash = el('div', 'myc-vp-flash');
		w.appendChild(flash);
		var bar = el('div', 'myc-vp-bar');
		var prog = el('div', 'myc-vp-prog');
		prog.setAttribute('role', 'slider');
		prog.setAttribute('aria-label', 'Priebeh videa');
		prog.innerHTML = '<div class="tr"></div><div class="bf"></div><div class="fl"></div><div class="kn"></div><div class="tip"></div>';
		bar.appendChild(prog);
		var row = el('div', 'myc-vp-row');
		var bPlay = btn('pl', 'Prehrať (k)', VP_IC.play);
		var bBack = btn('', 'Späť o 10 s (j)', VP_IC.back);
		var bFwd = btn('', 'Dopredu o 10 s (l)', VP_IC.fwd);
		var bVol = btn('vo', 'Stlmiť (m)', VP_IC.vol);
		var vs = document.createElement('input');
		vs.type = 'range';
		vs.min = 0;
		vs.max = 1;
		vs.step = 0.05;
		vs.className = 'myc-vp-vs';
		vs.setAttribute('aria-label', 'Hlasitosť');
		var tm = el('span', 'myc-vp-t', '0:00 / 0:00');
		var sp = el('span', 'myc-vp-sp');
		var bRate = btn('rt', 'Rýchlosť prehrávania', '1×');
		var bPip = btn('', 'Obraz v obraze', VP_IC.pip);
		var bFs = btn('', 'Celá obrazovka (f)', VP_IC.fs);
		[bPlay, bBack, bFwd, bVol, vs, tm, sp, bRate].forEach(function (x) {
			row.appendChild(x);
		});
		if (document.pictureInPictureEnabled) {
			row.appendChild(bPip);
		}
		row.appendChild(bFs);
		bar.appendChild(row);
		w.appendChild(bar);
		// 1.0.43: úzky prehrávač (mobil, bublina) – menej dôležité tlačidlá sa skryjú podľa šírky prehrávača, nie obrazovky
		bBack.classList.add('sk');
		bFwd.classList.add('sk');
		bPip.classList.add('pp');
		if (window.ResizeObserver) {
			new ResizeObserver(function () {
				var cw = w.clientWidth;
				if (cw) {
					w.classList.toggle('vp-n1', cw < 400);
					w.classList.toggle('vp-n2', cw < 300);
					w.classList.toggle('vp-n3', cw < 220);
				}
			}).observe(w);
		}
		var menu = el('div', 'myc-vp-menu');
		w.appendChild(menu);
		var drawMenu = function () {
			menu.innerHTML = '';
			menu.appendChild(el('div', 'h', 'Rýchlosť'));
			var g = el('div', 'g');
			menu.appendChild(g);
			VP_SPEEDS.forEach(function (r) {
				var o = el('button', 'o' + (Math.abs(v.playbackRate - r) < 0.01 ? ' on' : ''));
				o.type = 'button';
				o.appendChild(el('span', '', r === 1 ? 'Normálna' : vpRate(r)));
				o.addEventListener('click', function (e) {
					e.stopPropagation();
					v.playbackRate = r;
					menu.classList.remove('on');
				});
				g.appendChild(o);
			});
			var lp = el('button', 'o lp' + (v.loop ? ' on' : ''));
			lp.type = 'button';
			lp.innerHTML = VP_IC.loop;
			lp.appendChild(el('span', '', 'Opakovať'));
			lp.addEventListener('click', function (e) {
				e.stopPropagation();
				v.loop = !v.loop;
				drawMenu();
			});
			menu.appendChild(lp);
			var dl = el('a', 'o');
			dl.href = url;
			dl.setAttribute('download', '');
			dl.innerHTML = VP_IC.dl;
			dl.appendChild(el('span', '', 'Stiahnuť'));
			menu.appendChild(dl);
		};
		var hideT = 0;
		var wake = function () {
			w.classList.remove('idle');
			clearTimeout(hideT);
			if (!v.paused && !menu.classList.contains('on')) {
				hideT = setTimeout(function () {
					w.classList.add('idle');
				}, 2500);
			}
		};
		var flashT = 0;
		var say = function (t) {
			flash.textContent = t;
			flash.classList.add('on');
			clearTimeout(flashT);
			flashT = setTimeout(function () {
				flash.classList.remove('on');
			}, 650);
		};
		var resolving = false;
		var toggle = function () {
			if (!v.getAttribute('src') && opt.resolve) {
				if (resolving) {
					return;
				}
				resolving = true;
				w.classList.add('loading');
				big.title = 'Načítavam video…';
				opt.resolve(function (src, err) {
					resolving = false;
					w.classList.remove('loading');
					big.title = 'Prehrať';
					if (!src) {
						say(err || 'Video nie je dostupné');
						return;
					}
					v.preload = 'auto';
					v.src = src;
					var p0 = v.play();
					if (p0 && p0.catch) {
						p0.catch(function () {});
					}
				}, function (msg) {
					big.title = msg || 'Načítavam video…';
				});
				return;
			}
			if (v.paused || v.ended) {
				var p = v.play();
				if (p && p.catch) {
					p.catch(function () {});
				}
			} else {
				v.pause();
			}
		};
		// 1.0.27: video z NAS – kópia na serveri sa po čase zmaže (a adresa zastará); pri chybe načítania si vypýtať
		// novú adresu a pokračovať od toho istého miesta (napr. v aplikácii otvorenej cez noc)
		if (opt.resolve) {
			var reT = 0;
			v.addEventListener('error', function () {
				if (!v.getAttribute('src') || Date.now() - reT < 20000) {
					return;
				}
				reT = Date.now();
				var at = v.currentTime || 0;
				v.removeAttribute('src');
				v.load();
				if (at > 1) {
					v.addEventListener('loadedmetadata', function once() {
						v.removeEventListener('loadedmetadata', once);
						try {
							v.currentTime = at;
						} catch (e) {}
					});
				}
				toggle();
			});
		}
		var seek = function (d) {
			if (!isFinite(v.duration)) {
				return;
			}
			v.currentTime = Math.min(v.duration, Math.max(0, v.currentTime + d));
			say((d > 0 ? '+' : '−') + Math.abs(d) + ' s');
			wake();
		};
		var setVol = function (x) {
			v.volume = Math.min(1, Math.max(0, x));
			v.muted = v.volume === 0;
			say('Hlasitosť ' + Math.round(v.volume * 100) + ' %');
		};
		var fsOn = function () {
			return (document.fullscreenElement || document.webkitFullscreenElement) === w;
		};
		var fs = function () {
			if (fsOn()) {
				(document.exitFullscreen || document.webkitExitFullscreen).call(document);
			} else if (w.requestFullscreen) {
				w.requestFullscreen().catch(function () {});
			} else if (w.webkitRequestFullscreen) {
				w.webkitRequestFullscreen();
			} else if (v.webkitEnterFullscreen) {
				v.webkitEnterFullscreen(); // iPhone
			}
		};
		var paint = function () {
			var d = isFinite(v.duration) ? v.duration : 0;
			var p = d ? v.currentTime / d * 100 : 0;
			prog.querySelector('.fl').style.width = p + '%';
			prog.querySelector('.kn').style.left = p + '%';
			var b = 0;
			for (var i = 0; i < v.buffered.length; i++) {
				if (v.buffered.start(i) <= v.currentTime) {
					b = v.buffered.end(i);
				}
			}
			prog.querySelector('.bf').style.width = (d ? b / d * 100 : 0) + '%';
			tm.textContent = vpTime(v.currentTime) + ' / ' + vpTime(d);
			prog.setAttribute('aria-valuenow', Math.round(v.currentTime));
			prog.setAttribute('aria-valuemax', Math.round(d));
		};
		var paintPlay = function () {
			var pz = v.paused || v.ended;
			w.classList.toggle('paused', pz);
			bPlay.innerHTML = pz ? VP_IC.play : VP_IC.pause;
			bPlay.setAttribute('aria-label', pz ? 'Prehrať (k)' : 'Pozastaviť (k)');
			bPlay.title = bPlay.getAttribute('aria-label');
			if (pz) {
				w.classList.remove('idle');
			} else {
				wake();
			}
		};
		var paintVol = function () {
			var m = v.muted || v.volume === 0;
			bVol.classList.toggle('mute', m);
			bVol.classList.toggle('low', !m && v.volume < 0.5);
			vs.value = m ? 0 : v.volume;
			vs.style.setProperty('--p', (m ? 0 : v.volume * 100) + '%');
			store.set('vp_vol', String(v.volume));
			store.set('vp_muted', v.muted ? '1' : '0');
		};
		v.addEventListener('play', function () {
			// naraz hrá len jedno video v chate
			document.querySelectorAll('.myc-vp video').forEach(function (o) {
				if (o !== v && !o.paused) {
					o.pause();
				}
			});
			paintPlay();
		});
		v.addEventListener('pause', paintPlay);
		v.addEventListener('ended', paintPlay);
		v.addEventListener('timeupdate', paint);
		v.addEventListener('progress', paint);
		v.addEventListener('loadedmetadata', paint);
		v.addEventListener('volumechange', paintVol);
		v.addEventListener('ratechange', function () {
			bRate.textContent = vpRate(v.playbackRate);
			bRate.classList.toggle('on', v.playbackRate !== 1);
			say(vpRate(v.playbackRate));
			drawMenu();
		});
		big.addEventListener('click', function (e) {
			e.stopPropagation();
			toggle();
		});
		bPlay.addEventListener('click', toggle);
		bBack.addEventListener('click', function () {
			seek(-10);
		});
		bFwd.addEventListener('click', function () {
			seek(10);
		});
		bVol.addEventListener('click', function () {
			if (v.muted || v.volume === 0) {
				v.muted = false;
				if (v.volume === 0) {
					v.volume = 0.5;
				}
			} else {
				v.muted = true;
			}
		});
		vs.addEventListener('input', function () {
			v.volume = parseFloat(vs.value);
			v.muted = v.volume === 0;
		});
		bRate.addEventListener('click', function (e) {
			e.stopPropagation();
			drawMenu();
			menu.classList.toggle('on');
			wake();
		});
		bPip.addEventListener('click', function () {
			if (document.pictureInPictureElement === v) {
				document.exitPictureInPicture().catch(function () {});
			} else {
				v.requestPictureInPicture().catch(function () {});
			}
		});
		bFs.addEventListener('click', fs);
		var fsChange = function () {
			var on = fsOn();
			w.classList.toggle('fs', on);
			bFs.innerHTML = on ? VP_IC.fsx : VP_IC.fs;
		};
		w.addEventListener('fullscreenchange', fsChange);
		w.addEventListener('webkitfullscreenchange', fsChange);
		// priebeh: klik a ťahanie, nad priebehom čas
		var at = function (e) {
			var r = prog.getBoundingClientRect();
			var x = ((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width;
			return Math.min(1, Math.max(0, x));
		};
		var drag = false;
		prog.addEventListener('pointerdown', function (e) {
			if (!isFinite(v.duration)) {
				return;
			}
			drag = true;
			prog.setPointerCapture(e.pointerId);
			v.currentTime = at(e) * v.duration;
			prog.classList.add('drag');
		});
		prog.addEventListener('pointermove', function (e) {
			var x = at(e), tip = prog.querySelector('.tip');
			if (isFinite(v.duration)) {
				tip.textContent = vpTime(x * v.duration);
				tip.style.left = x * 100 + '%';
				if (drag) {
					v.currentTime = x * v.duration;
				}
			}
		});
		var up = function () {
			drag = false;
			prog.classList.remove('drag');
		};
		prog.addEventListener('pointerup', up);
		prog.addEventListener('pointercancel', up);
		// klik na obraz: prehrať / pozastaviť; na dotyk: ťuk = ovládanie, dvojťuk vľavo/vpravo = ∓10 s, podržanie = 2×
		var lastTap = 0, tapT = 0, holdT = 0, held = false, rate0 = 1;
		v.addEventListener('pointerdown', function (e) {
			if (e.pointerType !== 'touch') {
				return;
			}
			held = false;
			holdT = setTimeout(function () {
				if (!v.paused) {
					held = true;
					rate0 = v.playbackRate;
					v.playbackRate = 2;
				}
			}, 500);
		});
		var release = function () {
			clearTimeout(holdT);
			if (held) {
				v.playbackRate = rate0;
			}
		};
		v.addEventListener('pointerup', release);
		v.addEventListener('pointercancel', release);
		v.addEventListener('click', function (e) {
			menu.classList.remove('on');
			if (held) {
				held = false;
				return;
			}
			var touch = e.pointerType === 'touch' || (window.matchMedia && matchMedia('(pointer: coarse)').matches);
			if (!touch) {
				toggle();
				return;
			}
			var now = Date.now(), r = w.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
			if (now - lastTap < 300) {
				clearTimeout(tapT);
				lastTap = 0;
				if (x < 0.35) {
					seek(-10);
				} else if (x > 0.65) {
					seek(10);
				} else {
					toggle();
				}
				return;
			}
			lastTap = now;
			tapT = setTimeout(function () {
				if (w.classList.contains('idle') || v.paused) {
					wake();
				} else {
					w.classList.add('idle');
				}
			}, 300);
		});
		v.addEventListener('dblclick', function (e) {
			if (e.pointerType !== 'touch') {
				fs();
			}
		});
		w.addEventListener('mousemove', wake);
		w.addEventListener('mouseleave', function () {
			if (!v.paused && !menu.classList.contains('on')) {
				w.classList.add('idle');
			}
		});
		// klávesy ako YouTube, len keď má prehrávač fokus (nie globálne)
		w.addEventListener('keydown', function (e) {
			if (e.target === vs || e.ctrlKey || e.metaKey || e.altKey) {
				return;
			}
			var k = e.key, d = isFinite(v.duration) ? v.duration : 0, done = true;
			if (k === ' ' || k === 'k' || k === 'K') {
				toggle();
			} else if (k === 'j' || k === 'J') {
				seek(-10);
			} else if (k === 'l' || k === 'L') {
				seek(10);
			} else if (k === 'ArrowLeft') {
				seek(-5);
			} else if (k === 'ArrowRight') {
				seek(5);
			} else if (k === 'ArrowUp') {
				setVol(v.volume + 0.05);
			} else if (k === 'ArrowDown') {
				setVol(v.volume - 0.05);
			} else if (k === 'm' || k === 'M') {
				bVol.click();
			} else if (k === 'f' || k === 'F') {
				fs();
			} else if (k === '>' || k === '<') {
				var i = VP_SPEEDS.indexOf(v.playbackRate);
				i = i < 0 ? 3 : i + (k === '>' ? 1 : -1);
				v.playbackRate = VP_SPEEDS[Math.max(0, Math.min(VP_SPEEDS.length - 1, i))];
			} else if (/^[0-9]$/.test(k) && d) {
				v.currentTime = d * parseInt(k, 10) / 10;
			} else if (k === 'Home') {
				v.currentTime = 0;
			} else if (k === 'End' && d) {
				v.currentTime = d;
			} else if (k === 'Escape' && menu.classList.contains('on')) {
				menu.classList.remove('on');
			} else {
				done = false;
			}
			if (done) {
				e.preventDefault();
				e.stopPropagation();
				wake();
			}
		});
		if (!videoPlayer.docClick) {
			videoPlayer.docClick = true; // jedno počúvanie pre všetky prehrávače: klik mimo zavrie ponuku rýchlosti
			document.addEventListener('click', function (e) {
				document.querySelectorAll('.myc-vp-menu.on').forEach(function (mn) {
					if (!mn.parentNode.contains(e.target)) {
						mn.classList.remove('on');
					}
				});
			});
		}
		paintVol();
		paint();
		return w;
	};
	// prehrávač zvuku (0.88.0, štýl Zrkadlová vlna): karta s názvom, vlna zo skutočného zvuku zrkadlená hore aj dole,
	// odohraná časť červená, pri prechode myšou čas, klik/ťahanie do vlny posúva, ±10 s, rýchlosť 1× / 1,5× / 2×, stiahnutie
	// opt: title, meta, dl (false = bez tlačidla Stiahnuť, napr. v karte asistenta)
	var voicePlayer = function (url, opt) {
		opt = opt || {};
		var w = el('div', 'myc-voice myc-au');
		var au = new Audio();
		au.preload = Saver.on() ? 'none' : 'metadata';
		au.src = url;
		Dev.sink(au);
		var isVoice = /\/hlasova-sprava-\d+s\.[a-z0-9]+$/i.test(url);
		var fname = url.split('?')[0].split('/').pop();
		try {
			fname = decodeURIComponent(fname);
		} catch (x) {}
		var ext = (fname.split('.').pop() || '').toUpperCase();
		var mm = /-(\d+)s\.[a-z0-9]+$/i.exec(url);
		var total = isVoice && mm ? +mm[1] : 0;
		var top = el('div', 'top');
		var pb = el('button', 'pp');
		pb.type = 'button';
		pb.setAttribute('aria-label', 'Prehrať');
		var ICP = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>';
		var ICS = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4.5" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4.5" height="14" rx="1.2" fill="currentColor"/></svg>';
		pb.innerHTML = ICP;
		var ti = el('div', 'ti');
		var tb = el('b');
		tb.textContent = opt.title || (isVoice ? 'Hlasová správa' : fname);
		var tm2 = el('span');
		tm2.textContent = opt.meta || (isVoice ? '🎤 hlasovka' : ext + ' · zvuk');
		ti.appendChild(tb);
		ti.appendChild(tm2);
		var tt = el('small', 'tm');
		top.appendChild(pb);
		top.appendChild(ti);
		top.appendChild(tt);
		var wf = el('div', 'wf');
		wf.setAttribute('role', 'slider');
		wf.setAttribute('aria-label', 'Pozícia v nahrávke (šípky posúvajú o 5 s)');
		wf.tabIndex = 0;
		var cv = el('canvas');
		var tip = el('span', 'tip');
		wf.appendChild(cv);
		wf.appendChild(tip);
		var bot = el('div', 'bot');
		var bk = el('button', '', '↺ 10 s');
		var fw = el('button', '', '10 s ↻');
		var sp = el('button', 'sp', '1×');
		[bk, fw, sp].forEach(function (x) {
			x.type = 'button';
			bot.appendChild(x);
		});
		bk.title = 'Späť o 10 s';
		fw.title = 'Dopredu o 10 s';
		sp.title = 'Rýchlosť prehrávania';
		if (opt.dl !== false) {
			var dl = el('a', 'dl', '⬇ Stiahnuť');
			dl.href = url;
			dl.setAttribute('download', fname);
			dl.title = 'Stiahnuť ' + fname;
			dl.addEventListener('click', function (e) {
				e.stopPropagation();
			});
			bot.appendChild(dl);
		}
		w.appendChild(top);
		w.appendChild(wf);
		w.appendChild(bot);
		var fmt = function (s) {
			s = Math.max(0, Math.floor(s || 0));
			return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
		};
		var dur = function () {
			return isFinite(au.duration) && au.duration > 0 ? au.duration : total;
		};
		var lv = Wave.fake(url), real = false, hov = -1;
		var paint = function () {
			var d = dur(), f = d ? Math.min(1, au.currentTime / d) : 0;
			wf.setAttribute('aria-valuenow', String(Math.round(f * 100)));
			tt.textContent = fmt(au.currentTime) + (d ? ' / ' + fmt(d) : '');
			var r = cv.getBoundingClientRect();
			if (!r.width || !r.height) {
				return;
			}
			var dpr = window.devicePixelRatio || 1, W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
			if (cv.width !== W || cv.height !== H) {
				cv.width = W;
				cv.height = H;
			}
			var c = cv.getContext('2d');
			c.setTransform(dpr, 0, 0, dpr, 0, 0);
			c.clearRect(0, 0, r.width, r.height);
			var cs = getComputedStyle(w);
			var acc = cs.getPropertyValue('--myc-acc').trim() || '#e3182b';
			var dim = cs.getPropertyValue('--myc-dim').trim() || '#9a9a9f';
			var n = Math.max(24, Math.floor(r.width / 3.5)), bw = r.width / n, mid = r.height * 0.62;
			var gp = c.createLinearGradient(0, 0, r.width, 0);
			gp.addColorStop(0, '#ff6a3d');
			gp.addColorStop(1, acc);
			for (var i = 0; i < n; i++) {
				var a0 = Math.floor(i * lv.length / n), a1 = Math.max(a0 + 1, Math.floor((i + 1) * lv.length / n)), v = 0;
				for (var k = a0; k < a1; k++) {
					v = Math.max(v, lv[k] || 0);
				}
				if (!real) {
					v *= 0.55;
				}
				var fr = (i + 0.5) / n, done = fr <= f, hv = hov >= 0 && fr <= hov && !done;
				var up = Math.max(2, v * (mid - 2)), dn = Math.max(1, v * (r.height - mid - 2)), bx = Math.max(1.2, bw - 1.2);
				c.fillStyle = done ? gp : dim;
				c.globalAlpha = done ? 1 : hv ? 0.75 : 0.42;
				c.fillRect(i * bw, mid - up, bx, up);
				c.globalAlpha = done ? 0.4 : hv ? 0.35 : 0.18;
				c.fillRect(i * bw, mid + 1, bx, dn);
			}
			c.globalAlpha = 1;
		};
		var draw = function (x) {
			lv = x;
			real = true;
			paint();
		};
		var raf = 0;
		var tick = function () {
			paint();
			raf = au.paused ? 0 : requestAnimationFrame(tick);
		};
		pb.addEventListener('click', function (e) {
			e.stopPropagation();
			if (au.paused) {
				document.querySelectorAll('.myc-voice.on').forEach(function (o) {
					if (o !== w && o._au) {
						o._au.pause();
					}
				});
				au.play().catch(function () {
					toast('Nahrávku sa nepodarilo prehrať.');
				});
			} else {
				au.pause();
			}
		});
		w._au = au;
		au.addEventListener('play', function () {
			w.classList.add('on');
			pb.innerHTML = ICS;
			pb.setAttribute('aria-label', 'Pozastaviť');
			Wave.real(url, draw);
			if (!raf) {
				raf = requestAnimationFrame(tick);
			}
		});
		au.addEventListener('pause', function () {
			w.classList.remove('on');
			pb.innerHTML = ICP;
			pb.setAttribute('aria-label', 'Prehrať');
			paint();
		});
		au.addEventListener('ended', function () {
			au.currentTime = 0;
			paint();
		});
		au.addEventListener('loadedmetadata', paint);
		au.addEventListener('timeupdate', function () {
			if (!raf) {
				paint();
			}
		});
		var seek = function (f) {
			var d = dur();
			if (d) {
				au.currentTime = Math.max(0, Math.min(0.999, f)) * d;
				paint();
			}
		};
		var fx = function (e) {
			var r = wf.getBoundingClientRect();
			return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
		};
		var drag = false;
		wf.addEventListener('pointerdown', function (e) {
			e.stopPropagation();
			drag = true;
			try {
				wf.setPointerCapture(e.pointerId);
			} catch (x) {}
			seek(fx(e));
		});
		wf.addEventListener('pointermove', function (e) {
			if (drag) {
				seek(fx(e));
			}
			if (e.pointerType === 'mouse') {
				hov = fx(e);
				var d = dur();
				tip.textContent = d ? fmt(hov * d) : '';
				tip.style.left = (hov * 100) + '%';
				w.classList.toggle('hov', !!d);
				paint();
			}
		});
		wf.addEventListener('pointerup', function () {
			drag = false;
		});
		wf.addEventListener('pointerleave', function () {
			hov = -1;
			w.classList.remove('hov');
			paint();
		});
		wf.addEventListener('click', function (e) {
			e.stopPropagation();
		});
		wf.addEventListener('keydown', function (e) {
			var d = dur();
			if (d && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
				e.preventDefault();
				e.stopPropagation();
				seek((au.currentTime + (e.key === 'ArrowRight' ? 5 : -5)) / d);
			} else if (e.key === ' ' || e.key === 'Enter') {
				e.preventDefault();
				e.stopPropagation();
				pb.click();
			}
		});
		bk.addEventListener('click', function (e) {
			e.stopPropagation();
			au.currentTime = Math.max(0, au.currentTime - 10);
			paint();
		});
		fw.addEventListener('click', function (e) {
			e.stopPropagation();
			var d = dur();
			au.currentTime = d ? Math.min(d - 0.1, au.currentTime + 10) : au.currentTime + 10;
			paint();
		});
		sp.addEventListener('click', function (e) {
			e.stopPropagation();
			var nx = au.playbackRate === 1 ? 1.5 : au.playbackRate === 1.5 ? 2 : 1;
			au.playbackRate = nx;
			sp.textContent = (nx === 1.5 ? '1,5' : nx) + '×';
		});
		if ('ResizeObserver' in window) {
			new ResizeObserver(function () {
				paint();
			}).observe(wf);
		} else {
			setTimeout(paint, 0);
		}
		Wave.watch(w, url, draw);
		return w;
	};
	// hlas od asistenta: karta s prehrávačom a prepisom (rozbaliť, kopírovať, stiahnuť)
	var ttsCard = function (url, said) {
		var c = el('div', 'myc-ttscard');
		c.appendChild(voicePlayer(url, { title: 'Hlasová odpoveď', meta: '🔊 ' + (url.split('.').pop() || 'mp3').toUpperCase(), dl: false }));
		said = String(said || '').trim().replace(/^[„"“]+|[“"”]+$/g, '').trim();
		var bar = el('div', 'bt');
		if (said) {
			var p = el('p', 'tx');
			p.textContent = '„' + said + '“';
			c.appendChild(p);
			var more = el('button', '', 'Zobraziť celý text');
			more.type = 'button';
			more.addEventListener('click', function (e) {
				e.stopPropagation();
				var o = c.classList.toggle('open');
				more.textContent = o ? 'Skryť text' : 'Zobraziť celý text';
			});
			var cp = el('button', '', 'Kopírovať text');
			cp.type = 'button';
			cp.addEventListener('click', function (e) {
				e.stopPropagation();
				(navigator.clipboard ? navigator.clipboard.writeText(said) : Promise.reject()).then(function () {
					toast('Text je skopírovaný.');
				}, function () {
					toast('Text sa nepodarilo skopírovať.');
				});
			});
			bar.appendChild(more);
			bar.appendChild(cp);
			// krátky text netreba rozbaľovať
			setTimeout(function () {
				if (p.scrollHeight <= p.clientHeight + 2) {
					more.remove();
				}
			}, 0);
		}
		var dl = el('a', 'dl', '⬇ ' + (url.split('.').pop() || 'mp3').toUpperCase());
		dl.href = url;
		dl.setAttribute('download', '');
		dl.title = 'Stiahnuť nahrávku';
		dl.addEventListener('click', function (e) {
			e.stopPropagation();
		});
		bar.appendChild(dl);
		c.appendChild(bar);
		return c;
	};
	// nahrávanie príloh do My Storage po kúskoch (8 MB), potom jedna správa s adresami súborov
	var Upl = {
		drop: null,
		pend: [], // vybrané súbory čakajú na Poslať (nič sa neposiela samo)
		tray: null,
		clear: function () {
			Upl.pend.forEach(function (x) {
				if (x.u) {
					URL.revokeObjectURL(x.u);
				}
			});
			Upl.pend = [];
			if (Upl.tray) {
				Upl.tray.remove();
				Upl.tray = null;
			}
		},
		// pridať súbory do prípravy: náhľady nad poľom, ✕ odoberie; odošlú sa až tlačidlom Poslať (s textom ako popisom)
		add: function (files, ta) {
			var tr0 = roomById(S.room);
			if (tr0 && tr0.txoMe) {
				toast('📝 V tejto miestnosti sú len písané správy – prílohy sú vypnuté.');
				return;
			}
			(files || []).forEach(function (fl) {
				if (Upl.pend.length < 10) {
					Upl.pend.push({ f: fl, u: Upl.kind(fl) === 'image' ? URL.createObjectURL(fl) : '' });
				}
			});
			if ((files || []).length && Upl.pend.length >= 10) {
				toast('Naraz najviac 10 príloh.');
			}
			Upl.draw(ta);
			if (ta) {
				ta.focus();
			}
		},
		draw: function (ta) {
			if (Upl.tray) {
				Upl.tray.remove();
				Upl.tray = null;
			}
			if (!Upl.pend.length) {
				return;
			}
			var t = el('div', 'myc-pend');
			t.appendChild(el('div', 'h', '📎 Pripravené na odoslanie – môžeš pripísať text a stlač Poslať'));
			var w = el('div', 'its');
			Upl.pend.forEach(function (x, i) {
				var it = el('div', 'it');
				if (x.u) {
					var im = el('img');
					im.src = x.u;
					im.alt = '';
					it.appendChild(im);
				} else {
					var ic = { video: '🎬', audio: '🎵', file: '📄' }[Upl.kind(x.f)] || '📄';
					it.appendChild(el('span', 'ic', ic));
				}
				var nm = el('small');
				nm.textContent = x.f.name || 'obrázok';
				it.appendChild(nm);
				var xb = el('button', 'x', '✕');
				xb.type = 'button';
				xb.title = 'Odobrať';
				xb.addEventListener('click', function () {
					if (x.u) {
						URL.revokeObjectURL(x.u);
					}
					Upl.pend.splice(i, 1);
					Upl.draw(ta);
				});
				it.appendChild(xb);
				w.appendChild(it);
			});
			t.appendChild(w);
			var form = foot.querySelector('.myc-form');
			foot.insertBefore(t, form || foot.firstChild);
			Upl.tray = t;
		},
		kind: function (fl) {
			var t = fl.type || '';
			return /^image\//.test(t) && !/heic|heif/.test(t) ? 'image' : /^video\//.test(t) ? 'video' : /^audio\//.test(t) ? 'audio' : 'file';
		},
		sapi: function (path, opts) {
			return api('../../my-storage/v1/' + path, opts);
		},
		one: function (fl, bar) {
			var st = C.storage, k = Upl.kind(fl);
			if (k === 'video' && !st.video) {
				return Promise.reject(new Error('Videá zatiaľ nemôžeš nahrávať.'));
			}
			if (fl.size > (st.max[k] || st.max.file)) {
				return Promise.reject(new Error(fl.name + ': súbor je príliš veľký (najviac ' + Math.round((st.max[k] || st.max.file) / 1048576) + ' MB).'));
			}
			return Upl.sapi('upload', { method: 'POST', body: { name: fl.name || 'obrazok.png', size: fl.size, type: fl.type || '', app: 'chat' } }).then(function (r) {
				var id = r.id, size = r.chunk, off = 0;
				var stop = function () {
					if (bar.cancel) {
						Upl.sapi('files/' + id, { method: 'DELETE' }).catch(function () {});
						throw new Error('Nahrávanie zrušené.');
					}
				};
				var next = function () {
					stop();
					if (off >= fl.size) {
						return Upl.sapi('upload/' + id + '/done', { method: 'POST' });
					}
					var fd = new FormData();
					fd.append('offset', off);
					fd.append('chunk', fl.slice(off, off + size), 'part');
					return Upl.sapi('upload/' + id, { method: 'POST', body: fd }).then(function (g) {
						off = g.got;
						bar.set(fl.size ? off / fl.size : 1);
						return next();
					});
				};
				// 1.0.68: video, zvuk a súbory priamo na NAS (nas.hedlajner.sk); keď NAS nejde, cez hosting od začiatku
				if (r.nas) {
					var noff = 0, tries = 0, nsize = r.nchunk || size;
					var nnext = function () {
						stop();
						if (noff >= fl.size) {
							return { done: true };
						}
						return fetch(r.nas + '?o=' + noff, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: fl.slice(noff, noff + nsize) }).then(function (res) {
							return res.json().catch(function () { return {}; }).then(function (g) {
								if (!res.ok || typeof g.got !== 'number') {
									throw new Error(g.error || ('NAS ' + res.status));
								}
								return g;
							});
						}).then(function (g) {
							noff = g.got;
							tries = 0;
							bar.set(fl.size ? noff / fl.size : 1);
							return nnext();
						}, function (e) {
							if (bar.cancel) {
								return stop();
							}
							if (++tries <= 3) { // krátky výpadok – skúsiť znova od toho istého miesta
								return new Promise(function (ok) { setTimeout(ok, 1500 * tries); }).then(nnext);
							}
							throw e;
						});
					};
					return nnext().then(function () {
						return Upl.sapi('upload/' + id + '/done', { method: 'POST', body: { nas: 1 } });
					}, function (e) {
						if (bar.cancel || /zrušené/.test(e.message || '')) {
							throw e;
						}
						if (window.console) {
							console.warn('[My Chat] nahrávanie na NAS zlyhalo, idem cez hosting:', e.message);
						}
						off = 0;
						bar.set(0);
						return next();
					});
				}
				return next();
			});
		},
		send: function (files, ta) {
			files = (files || []).slice(0, 10);
			if (!files.length || !C.storage) {
				return;
			}
			var room0 = S.room;
			var box = el('div', 'myc-upl');
			var lbl = el('span', 'l');
			var prog = el('span', 'p');
			var pin = el('i');
			prog.appendChild(pin);
			var cx = el('button', '', '✕');
			cx.type = 'button';
			cx.title = 'Zrušiť nahrávanie';
			box.appendChild(lbl);
			box.appendChild(prog);
			box.appendChild(cx);
			var form = foot.querySelector('.myc-form');
			foot.insertBefore(box, form || foot.firstChild);
			var bar = { cancel: false, i: 0, set: function (x) {
				var tot = (bar.i + Math.min(1, x)) / files.length;
				pin.style.width = Math.round(tot * 100) + '%';
				lbl.textContent = '📎 ' + (files.length > 1 ? (bar.i + 1) + '/' + files.length + ' · ' : '') + (files[bar.i].name || 'obrázok') + ' · ' + Math.round(Math.min(1, x) * 100) + ' %';
			} };
			cx.addEventListener('click', function () {
				bar.cancel = true;
			});
			var done = [];
			var chain = Promise.resolve();
			files.forEach(function (fl, i) {
				chain = chain.then(function () {
					bar.i = i;
					bar.set(0);
					return Upl.one(fl, bar).then(function (r) {
						done.push(r);
					});
				});
			});
			chain.then(function () {
				var cap = ta && S.room === room0 ? ta.value.trim() : '';
				if (cap) {
					ta.value = '';
					ta.dispatchEvent(new Event('input'));
				}
				var text = (cap ? cap + '\n' : '') + done.map(function (r) {
					return r.url;
				}).join('\n');
				return api('messages', { method: 'POST', body: { room: room0, text: text, files: done.map(function (r) {
					return r.id;
				}), ttl: ttlOf(room0) } }).then(function (m) {
					if (S.room === room0) {
						addMsgs([m]);
						body.scrollTop = body.scrollHeight;
					}
				});
			}).catch(function (e) {
				toast(e.message || 'Prílohu sa nepodarilo nahrať.');
			}).then(function () {
				box.remove();
			});
		}
	};
	// pretiahnutie súborov do okna chatu
	panel.addEventListener('dragover', function (e) {
		if (Upl.drop && e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') > -1) {
			e.preventDefault();
			panel.classList.add('myc-dropping');
		}
	});
	panel.addEventListener('dragleave', function (e) {
		if (e.target === panel || !panel.contains(e.relatedTarget)) {
			panel.classList.remove('myc-dropping');
		}
	});
	panel.addEventListener('drop', function (e) {
		panel.classList.remove('myc-dropping');
		if (Upl.drop && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
			e.preventDefault();
			Upl.drop(Array.prototype.slice.call(e.dataTransfer.files));
		}
	});
	var renderComposer = function () {
		Upl.clear();
		foot.innerHTML = '';
		S.editRow = null;
		S.replyRow = null;
		var roR = roomById(S.room);
		if (roR && roR.ro && roR.role !== 'owner' && roR.role !== 'mod') {
			if (!S.me || S.me.guest) {
				loginBox('📢 Sem píše len správca. Ostatné miestnosti a písanie sú pre prihlásených.');
			} else {
				foot.appendChild(el('div', 'myc-guest', roR.kind === 'room' ? '📢 Sem píše len správca webu.' : '📢 Do tohto kanála píše len zakladateľ a moderátori.'));
			}
			return;
		}
		if (!S.me) {
			if (C.guests) {
				guestForm();
			} else {
				loginBox('Písať môžu prihlásení.');
			}
			return;
		}
		if (S.me.guest && S.me.left === 0) {
			loginBox('Dnes si ako hosť napísal všetky správy. Ak chceš písať ďalej, prihlás sa.');
			return;
		}
		if (S.me.blocked) {
			foot.appendChild(el('div', 'myc-guest'));
			foot.firstChild.textContent = S.me.blocked;
			return;
		}
		var f = el('form', 'myc-form');
		var ta = el('textarea');
		ta.rows = 1;
		ta.lang = 'sk';
		fmtBar(ta);
		ta.spellcheck = myPrefs().spell === undefined ? true : !!+myPrefs().spell;
		var curRoom = roomById(S.room);
		var isE2E = !!(curRoom && curRoom.e2ee);
		ta.placeholder = S.me.guest ? 'Napíš správu ako ' + S.me.name + '…' : (isE2E ? '🔐 Šifrovaná správa' : 'Napíš správu') + (curRoom && curRoom.keep ? ' (zo servera sa zmaže po ' + ttlShort(curRoom.keep) + ')' : '') + '…';
		if (isE2E) {
			f.classList.add('e2e');
		}
		var btn = el('button', '', 'Poslať');
		S.sendBtn = btn;
		setTimeout(slowTick, 0);
		if (curRoom && curRoom.slowMe) {
			ta.placeholder = ta.placeholder.replace(/…$/, '') + ' · pomalý režim ' + slowText(curRoom.slow) + '…';
		}
		btn.type = 'submit';
		f.appendChild(ta);
		// 😊 smajlíky: bežné emoji, vlastné smajlíky a Výrobňa
		var emb = el('button', 'myc-ttl myc-emob', '😊');
		emb.type = 'button';
		emb.title = 'Smajlíky' + (S.me.guest ? '' : ' a výrobňa vlastných smajlíkov');
		emb.addEventListener('click', function () {
			Emo.open(emb, ta);
		});
		f.appendChild(emb);
		Emo.ac(ta, f); // :slovo → návrhy smajlíkov
		if (!S.me.guest && C.storage) {
			// 📎 prílohy (My Storage): obrázky, videá, zvuk, dokumenty; aj pretiahnutím do okna a Ctrl+V
			var att = el('button', 'myc-ttl myc-att', '📎');
			att.type = 'button';
			var fileIn = el('input');
			fileIn.type = 'file';
			fileIn.multiple = true;
			fileIn.hidden = true;
			if (isE2E) {
				att.disabled = true;
				att.title = 'V šifrovanom režime nie sú prílohy zatiaľ podporované';
			} else if (curRoom && curRoom.txoMe) {
				att.disabled = true;
				att.title = 'V tejto miestnosti sú len písané správy – prílohy sú vypnuté';
			} else {
				att.title = 'Pridať prílohu: obrázok, video, zvuk alebo dokument (alebo pretiahni súbor do okna, obrázok vlož cez Ctrl+V)';
			}
			att.addEventListener('click', function () {
				fileIn.click();
			});
			fileIn.addEventListener('change', function () {
				Upl.add(Array.prototype.slice.call(fileIn.files), ta);
				fileIn.value = '';
			});
			ta.addEventListener('paste', function (e) {
				var fs = [];
				Array.prototype.forEach.call((e.clipboardData && e.clipboardData.items) || [], function (it) {
					if (it.kind === 'file') {
						var fl = it.getAsFile();
						if (fl) {
							fs.push(fl);
						}
					}
				});
				if (fs.length && !isE2E) {
					e.preventDefault();
					Upl.add(fs, ta);
				}
			});
			Upl.drop = isE2E ? null : function (fs) {
				Upl.add(fs, ta);
			};
			f.appendChild(fileIn);
			f.appendChild(att);
			// 🎤 hlasová správa: klik spustí nahrávanie, potom Poslať alebo Zrušiť (najviac 5 minút)
			if (window.MediaRecorder && Dev.md && !isE2E) {
				var vb = el('button', 'myc-ttl myc-vrec', '🎤');
				vb.type = 'button';
				vb.title = 'Nahrať hlasovú správu';
				vb.addEventListener('click', function () {
					Voice.start(ta);
				});
				f.appendChild(vb);
			}
			// 📅 udalosť (0.82.0, nie v šifrovanom rozhovore)
			if (!isE2E) {
				var eb0 = el('button', 'myc-ttl myc-pollb', '📅');
				eb0.type = 'button';
				eb0.title = 'Naplánovať udalosť (napr. spoločné pozeranie zápasu)';
				eb0.addEventListener('click', function () {
					openEventForm(S.room);
				});
				f.appendChild(eb0);
			}
			// 📊 anketa (nie v šifrovanom rozhovore)
			if (!isE2E) {
				var pb0 = el('button', 'myc-ttl myc-pollb', '📊');
				pb0.type = 'button';
				pb0.title = 'Vytvoriť anketu';
				pb0.addEventListener('click', function () {
					openPollForm(S.room);
				});
				f.appendChild(pb0);
			}
		} else {
			Upl.drop = null;
		}
		if (!S.me.guest) {
			// časovač pre moje ďalšie správy v tejto miestnosti: predvolene vypnutý, platí kým je stránka otvorená (nepamätá sa)
			var tt = el('button', 'myc-ttl');
			tt.type = 'button';
			var showTtl = function () {
				var v = ttlNow();
				tt.textContent = v ? '⏳ ' + ttlShort(v) : '⏳';
				tt.classList.toggle('on', !!v);
				tt.title = v ? 'Moje správy sa zmažú po ' + (S.ttls[v] || ttlShort(v)) + ' (klikni pre zmenu)' : 'Moje správy sa nemažú (klikni a nastav, po akom čase sa majú zmazať)';
			};
			// popup s výberom času mazania nad tlačidlom
			var ttlPop = null;
			var ttlClose = function () {
				if (ttlPop) {
					ttlPop.remove();
					ttlPop = null;
					document.removeEventListener('pointerdown', ttlOut, true);
				}
			};
			var ttlOut = function (e) {
				if (ttlPop && !ttlPop.contains(e.target) && e.target !== tt) {
					ttlClose();
				}
			};
			tt.addEventListener('click', function () {
				if (ttlPop) {
					ttlClose();
					return;
				}
				var v = ttlNow();
				ttlPop = el('div', 'myc-ttlpop');
				ttlPop.setAttribute('role', 'menu');
				ttlPop.appendChild(el('div', 'h', 'Moje ďalšie správy v tejto miestnosti zmazať po:'));
				[0].concat(Object.keys(S.ttls).map(Number)).forEach(function (sec) {
					var o = el('button', sec === v ? 'on' : '', sec ? '⏳ ' + S.ttls[sec] : '♾️ Nemazať');
					o.type = 'button';
					o.setAttribute('role', 'menuitemradio');
					o.addEventListener('click', function () {
						S.ttlRoom[S.room] = sec;
						showTtl();
						ttlClose();
						toast(sec ? 'Ďalšie moje správy v tejto miestnosti sa zmažú po ' + S.ttls[sec] + '.' : 'Ďalšie moje správy sa nebudú mazať.');
						ta.focus();
					});
					ttlPop.appendChild(o);
				});
				f.appendChild(ttlPop);
				document.addEventListener('pointerdown', ttlOut, true);
			});
			showTtl();
			f.appendChild(tt);
		}
		f.appendChild(btn);
		foot.appendChild(el('div', 'myc-typing'));
		var note = elH('div', 'myc-note', '<span>Enter pošle, Shift a Enter nový riadok' + (S.me.guest ? '' : ', ↑ upraví moju správu') + '</span><span class="c"></span>');
		if (C.nbg && C.nbg * 1000 > Date.now() && !S.me.guest) {
			// ochrana nováčika (0.87.0): prvých 24 h bez cudzích odkazov a 1 správa za 10 s
			var nbh = Math.max(1, Math.ceil((C.nbg * 1000 - Date.now()) / 3600000));
			var nbn = el('span', 'myc-nbg');
			nbn.textContent = '🌱 Nový účet: ešte ' + nbh + ' h bez odkazov na iné weby a najviac 1 správa za 10 s';
			nbn.title = 'Ochrana pred spamom prvých 24 hodín po registrácii';
			note.insertBefore(nbn, note.firstChild);
		}
		if (curRoom && curRoom.txo) {
			// len text (0.94.0)
			var txn = el('span', 'myc-txon');
			txn.textContent = curRoom.txo >= 2 ? '📝 Len písaný text – bez odkazov, príloh a GIF-ov' : '📝 Bez príloh, GIF-ov a nálepiek';
			txn.title = curRoom.txoMe ? 'Nastavil správca miestnosti' : 'Na teba (správca) neplatí';
			note.insertBefore(txn, note.firstChild);
		}
		foot.appendChild(f);
		foot.appendChild(note);
		if (S.me.guest) {
			var gn = el('div', 'myc-note myc-gnote');
			gn.appendChild(document.createTextNode('Píšeš ako hosť ' + S.me.name + (S.me.left >= 0 ? ' · dnes ešte ' + S.me.left + ' správ' : '') + ' · '));
			var ch = el('a', '', 'zmeniť prezývku');
			ch.href = '#';
			ch.addEventListener('click', function (e) {
				e.preventDefault();
				guestForm(S.me.name);
			});
			gn.appendChild(ch);
			gn.appendChild(document.createTextNode(' · '));
			var lg = el('a', '', 'prihlásiť sa');
			lg.href = C.login;
			gn.appendChild(lg);
			foot.appendChild(gn);
		}
		var cnt = note.querySelector('.c');
		var grow = function () {
			ta.style.height = 'auto';
			ta.style.height = Math.min(120, ta.scrollHeight) + 'px';
			var words = ta.value.trim() ? ta.value.trim().split(/\s+/).length : 0;
			var left = (C.maxWords || 500) - words;
			cnt.textContent = left < 50 ? (left < 0 ? 'priveľa slov: ' + -left : 'zostáva ' + left + ' slov') : '';
		};
		var draftRoom = !isE2E ? S.room : 0;
		ta.addEventListener('input', function () {
			grow();
			sendTyping();
			if (draftRoom && !edit && S.room === draftRoom) {
				Draft.set(draftRoom, ta.value);
			}
		});
		if (draftRoom && !ta.value) {
			ta.value = Draft.get(draftRoom);
			if (ta.value) {
				setTimeout(grow, 0);
			}
		}
		// úprava mojich správ: šípka hore (v prázdnom poli alebo pri úprave) načíta moju poslednú správu, ďalšia staršiu,
		// šípka dole novšiu, Enter uloží zmenu, Esc zruší
		var edit = null;
		var editBar = el('div', 'myc-editbar');
		editBar.style.display = 'none';
		foot.insertBefore(editBar, f);
		var myRows = function () {
			return msgList ? Array.prototype.slice.call(msgList.querySelectorAll('.myc-m.mine')).filter(function (r) {
				return r._m && r._m.id > 0 && !r._m.del && (!r._m.e2e || r.dataset.plain !== undefined);
			}).reverse() : [];
		};
		var editStop = function (keep) {
			if (edit && edit.row) {
				edit.row.classList.remove('editing');
			}
			edit = null;
			editBar.style.display = 'none';
			f.classList.remove('editing');
			btn.textContent = 'Poslať';
			if (!keep) {
				ta.value = '';
			}
			grow();
		};
		var editAt = function (i) {
			var rows = myRows();
			if (i < 0) {
				editStop();
				return;
			}
			if (i >= rows.length) {
				return;
			}
			if (edit && edit.row) {
				edit.row.classList.remove('editing');
			}
			var r = rows[i];
			replyStop();
			edit = { i: i, row: r, m: r._m };
			r.classList.add('editing');
			r.scrollIntoView({ block: 'nearest' });
			ta.value = r._m.e2e ? r.dataset.plain : splitFwd(r._m.text).t;
			editBar.textContent = '';
			editBar.appendChild(el('span', '', '✏️ Upravuješ správu z ' + hhmm(r._m.t) + (rows.length > 1 ? ' · ↑ staršia, ↓ novšia' : '') + ' · Enter uloží, Esc zruší'));
			var x = el('button', '', '✕');
			x.type = 'button';
			x.title = 'Zrušiť úpravu';
			x.addEventListener('click', function () {
				editStop();
				ta.focus();
			});
			editBar.appendChild(x);
			editBar.style.display = '';
			f.classList.add('editing');
			btn.textContent = 'Uložiť';
			grow();
			ta.focus();
			ta.setSelectionRange(ta.value.length, ta.value.length);
		};
		// odpoveď na správu: pásik nad poľom, Enter pošle novú správu s citátom, Esc zruší
		var reply = null;
		var replyBar = el('div', 'myc-editbar myc-replybar');
		replyBar.style.display = 'none';
		foot.insertBefore(replyBar, f);
		var replyStop = function () {
			reply = null;
			replyBar.style.display = 'none';
		};
		S.replyRow = function (row) {
			var m0 = row._m;
			if (!m0 || m0.id <= 0) {
				return;
			}
			if (edit) {
				editStop();
			}
			var txt = m0.e2e ? row.dataset.plain : m0.text;
			reply = { id: m0.id, name: m0.user.name, q: snip(txt === undefined ? '' : fmtStrip(txt)) };
			replyBar.textContent = '';
			var sp0 = el('span');
			sp0.appendChild(document.createTextNode('↩️ Odpovedáš: '));
			var nb = el('b', '', m0.user.name);
			nameCol(nb, m0.user.name);
			sp0.appendChild(nb);
			sp0.appendChild(document.createTextNode(reply.q ? ' – ' + reply.q : ''));
			replyBar.appendChild(sp0);
			var x0 = el('button', '', '✕');
			x0.type = 'button';
			x0.title = 'Zrušiť odpoveď';
			x0.addEventListener('click', function () {
				replyStop();
				ta.focus();
			});
			replyBar.appendChild(x0);
			replyBar.style.display = '';
			ta.focus();
		};
		S.editRow = function (row) {
			var i = myRows().indexOf(row);
			if (i < 0) {
				toast('Túto správu tu upraviť nejde (šifrovanú správu treba najprv otvoriť v tomto prehliadači).');
				return;
			}
			editAt(i);
		};
		ta.addEventListener('keydown', function (e) {
			e.stopPropagation();
			if (S.me && !S.me.guest && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
				var onFirst = ta.value.lastIndexOf('\n', ta.selectionStart - 1) < 0;
				var onLast = ta.value.indexOf('\n', ta.selectionEnd) < 0;
				if (e.key === 'ArrowUp' && (edit ? onFirst : !ta.value)) {
					e.preventDefault();
					editAt(edit ? edit.i + 1 : 0);
					return;
				}
				if (e.key === 'ArrowDown' && edit && onLast) {
					e.preventDefault();
					editAt(edit.i - 1);
					return;
				}
				if (e.key === 'Escape' && edit) {
					e.preventDefault();
					editStop();
					return;
				}
				if (e.key === 'Escape' && reply) {
					e.preventDefault();
					replyStop();
					return;
				}
			}
			var enterSend = myPrefs().enter_send === undefined || +myPrefs().enter_send;
			if (e.key === 'Enter' && !e.isComposing && ((enterSend && !e.shiftKey) || (!enterSend && (e.ctrlKey || e.metaKey)))) {
				e.preventDefault();
				f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new Event('submit'));
			}
		});
		// @ v správe: ponuka ľudí podľa mena v chate (šípky, Enter alebo Tab vyberie, Esc zavrie)
		var menPicked = {}; // vybraní cez @: meno → ID (pri odoslaní dostanú upozornenie)
		var menIds = function (text) {
			var lt = text.toLowerCase();
			return Object.keys(menPicked).filter(function (nm) {
				return lt.indexOf('@' + nm.toLowerCase()) >= 0;
			}).map(function (nm) {
				return menPicked[nm];
			});
		};
		if (true) { // 1.0.41: ponuka @ aj pre hosťa (server mu dá len asistenta a správcov)
			var mnBox = el('div', 'myc-mention');
			mnBox.style.display = 'none';
			f.appendChild(mnBox);
			var mn = { list: [], i: 0, start: -1, tmr: null, seq: 0 };
			var mnClose = function () {
				mnBox.style.display = 'none';
				mn.list = [];
				mn.start = -1;
			};
			var mnPick = function (u) {
				var v = ta.value, pos = ta.selectionStart;
				var ins = '@' + u.name + ' ';
				menPicked[u.name] = u.id;
				ta.value = v.slice(0, mn.start) + ins + v.slice(pos);
				var c = mn.start + ins.length;
				ta.setSelectionRange(c, c);
				mnClose();
				ta.focus();
				ta.dispatchEvent(new Event('input'));
			};
			var mnDraw = function () {
				mnBox.innerHTML = '';
				mnBox.appendChild(el('div', 'myc-mn-h', 'Spomenúť v správe'));
				if (!mn.list.length) {
					mnClose();
					return;
				}
				mn.list.forEach(function (u, k) {
					var b = el('button', 'myc-mn' + (k === mn.i ? ' on' : ''));
					b.type = 'button';
					b.appendChild(avatarEl({ name: u.name, av: u.av, st: u.on ? u.st || 'online' : '' }, 'myc-av myc-rav' + (u.on ? ' is-on' : '')));
					var tx = el('span', 'myc-mn-t');
					var nm = el('b');
					nm.textContent = u.name;
					tx.appendChild(nm);
					tx.appendChild(el('small', '', u.bot ? '🤖 asistent' : (u.on ? 'online' : 'offline')));
					b.appendChild(tx);
					b.addEventListener('mousedown', function (ev) {
						ev.preventDefault();
						mnPick(u);
					});
					mnBox.appendChild(b);
				});
				mnBox.style.display = '';
			};
			ta.addEventListener('input', function () {
				var pos = ta.selectionStart;
				var m = /(^|\s)@([^\s@]{0,24})$/.exec(ta.value.slice(0, pos));
				if (!m) {
					mnClose();
					return;
				}
				mn.start = pos - m[2].length - 1;
				clearTimeout(mn.tmr);
				var q = m[2], seq = ++mn.seq;
				mn.tmr = setTimeout(function () {
					api('mention?room=' + (curRoom ? curRoom.id : 0) + '&q=' + encodeURIComponent(q)).then(function (d) {
						if (seq !== mn.seq || mn.start < 0) {
							return;
						}
						mn.list = d.users || [];
						mn.i = 0;
						mnDraw();
					}, function () {});
				}, 120);
			});
			ta.addEventListener('blur', function () {
				setTimeout(mnClose, 150);
			});
			f.addEventListener('keydown', function (e) {
				if (!mn.list.length || mnBox.style.display === 'none') {
					return;
				}
				if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
					mn.i = (mn.i + (e.key === 'ArrowDown' ? 1 : mn.list.length - 1)) % mn.list.length;
					mnDraw();
				} else if (e.key === 'Enter' || e.key === 'Tab') {
					mnPick(mn.list[mn.i]);
				} else if (e.key === 'Escape') {
					mnClose();
				} else {
					return;
				}
				e.preventDefault();
				e.stopPropagation();
			}, true);
		}
		f.addEventListener('submit', function (e) {
			e.preventDefault();
			if (!edit && Upl.pend.length) {
				// prílohy z prípravy: nahrajú sa a odošlú s textom ako popisom
				var fs0 = Upl.pend.map(function (x) {
					return x.f;
				});
				Upl.clear();
				ta.value = smileys(ta.value.trim());
				Upl.send(fs0, ta);
				return;
			}
			var text = smileys(ta.value.trim());
			if (edit) {
				var ed = edit;
				var old = ed.m.e2e ? ed.row.dataset.plain : ed.m.text;
				if (!text || text === old) {
					if (!text) {
						toast('Prázdna správa sa neuloží. Ak ju chceš odstrániť, zmaž ju.');
						return;
					}
					editStop();
					return;
				}
				editStop();
				ta.focus();
				var editP = ed.m.e2e ? E2E.encrypt(ed.m.room, wrapReply(text, ed.m.reply ? ed.row._q || '' : null)).then(function (x3) {
					return api('messages/' + ed.m.id + '/edit', { method: 'POST', body: { text: x3.payload, e2e: 1 } });
				}) : api('messages/' + ed.m.id + '/edit', { method: 'POST', body: { text: text } });
				editP.then(function (m2) {
					replaceMsg(m2);
				}, function (err) {
					toast(err.message);
					if (!ta.value) {
						ta.value = text;
						grow();
					}
				});
				return;
			}
			if (!text) {
				return;
			}
			var slw = slowLeft(S.room);
			if (slw > 0) {
				toast('Pomalý režim: ďalšiu správu môžeš poslať o ' + slw + ' s.');
				return;
			}
			// odoslanie hneď uvoľní pole aj tlačidlo (správa ide na pozadí, viac správ ide v poradí za sebou);
			// pri chybe sa text vráti do poľa
			ta.value = '';
			Draft.set(draftRoom, '');
			grow();
			ta.focus();
			S.idle = 0;
			var room0 = S.room;
			var r0 = roomById(room0);
			var rp0 = reply;
			var men0 = menIds(text);
			menPicked = {};
			replyStop();
			var timeout = function (p) {
				return Promise.race([p, new Promise(function (res, rej) {
					setTimeout(function () {
						rej(new Error('Správa sa neodoslala (server neodpovedá), skús znova.'));
					}, 20000);
				})]);
			};
			var sendP = timeout(sendQ.then(function () {
				return r0 && r0.e2ee ? E2E.encrypt(room0, wrapReply(text, rp0 ? rp0.q : null)).then(function (x2) {
				if (x2.missing.length) {
					toast('Bez kľúča (správu neprečíta, kým neotvorí chat): ' + x2.missing.join(', '));
				}
				return api('messages', { method: 'POST', body: { room: room0, text: x2.payload, e2e: 1, ttl: ttlOf(room0), reply: rp0 ? rp0.id : 0, men: men0 } });
			}) : api('messages', { method: 'POST', body: { room: room0, text: text, ttl: ttlOf(room0), reply: rp0 ? rp0.id : 0, men: men0 } });
			}));
			sendQ = sendP.catch(function () {});
			slowStart(room0);
			// správa sa ukáže hneď (bledšia, ⏳), server ju potvrdí v pozadí (hosting odpovedá aj 1 – 2 s)
			var tmpN = null;
			if (msgList && S.room === room0) {
				var myU = null;
				var mineRows = msgList.querySelectorAll('.myc-m.mine');
				if (mineRows.length && mineRows[mineRows.length - 1]._m) {
					myU = mineRows[mineRows.length - 1]._m.user;
				}
				var allRows = msgList.querySelectorAll('.myc-m');
				var prevM = allRows.length ? allRows[allRows.length - 1]._m : null;
				try {
					tmpN = msgNode({ id: -Date.now(), room: room0, user: myU || { id: S.me.id, name: S.me.name, av: S.me.av || '' }, text: text, t: Math.floor(Date.now() / 1000), mine: true, e2e: false, exp: 0, reply: rp0 ? { id: rp0.id, name: rp0.name, text: rp0.q } : null, rx: [] }, prevM);
					tmpN.classList.add('myc-pending');
					tmpN.removeAttribute('data-id');
					tmpN.dataset.pend = text;
					var emp0 = msgList.querySelector('.myc-empty');
					if (emp0) {
						emp0.remove();
					}
					msgList.appendChild(tmpN);
					body.scrollTop = body.scrollHeight;
				} catch (e) {
					tmpN = null;
				}
			}
			sendP.then(function (m) {
				if (tmpN) {
					tmpN.remove();
				}
				if (S.room === room0) {
					addMsgs([m]);
					body.scrollTop = body.scrollHeight;
				}
				if (S.me && S.me.guest) {
					if (S.me.left > 0) S.me.left--;
					var gl = foot.querySelector('.myc-gnote');
					if (gl && gl.firstChild) {
						gl.firstChild.textContent = 'Píšeš ako hosť ' + S.me.name + (S.me.left >= 0 ? ' · dnes ešte ' + S.me.left + ' správ' : '') + ' · ';
					}
				}
			}, function (err) {
				if (tmpN) {
					tmpN.remove();
				}
				toast(err.message);
				if (S.room === room0 && !ta.value) {
					ta.value = text; // neodoslaný text späť do poľa
					grow();
				}
				if (err.code === 'myc_login' && S.me && S.me.guest) {
					S.me.left = 0;
					renderComposer();
				}
				if (err.code === 'myc_slow') {
					slowStart(room0, err.data.wait);
				}
			});
		});
		// šifrovaná miestnosť: kľúče pripraviť vopred, aby odoslanie nečakalo
		if (isE2E) {
			E2E.ensure().then(function () {
				return E2E.prefetch && E2E.prefetch(S.room);
			}).catch(function () {});
		}
		setTimeout(function () {
			if (window.matchMedia('(pointer: fine)').matches) {
				ta.focus();
			}
		}, 50);
	};
	// pomalý režim (0.78.0): po odoslaní odpočítavanie na tlačidle Poslať
	S.slowUntil = {};
	var slowLeft = function (rid) {
		var r = roomById(rid);
		if (!r || !r.slowMe) {
			return 0;
		}
		return Math.max(0, Math.ceil(((S.slowUntil[rid] || 0) - Date.now()) / 1000));
	};
	var slowTick = function () {
		var b = S.sendBtn;
		if (!b || !b.isConnected) {
			return;
		}
		var left = slowLeft(S.room);
		b.classList.toggle('myc-slowb', left > 0);
		b.textContent = left > 0 ? '⏳ ' + left + ' s' : 'Poslať';
		b.title = left > 0 ? 'Pomalý režim: ďalšiu správu môžeš poslať o ' + left + ' s' : '';
		if (left > 0) {
			clearTimeout(S.slowT);
			S.slowT = setTimeout(slowTick, 1000);
		}
	};
	var slowStart = function (rid, sec) {
		var r = roomById(rid);
		if (!r || !r.slowMe) {
			return;
		}
		S.slowUntil[rid] = Date.now() + (sec || r.slowMe) * 1000;
		slowTick();
	};
	var openRoom = function (id) {
		tipHide();
		WT.close(); // vysielačka sa používa samostatne
		if (S.room && S.room !== id) {
			savePos(); // zapamätať, kde som v predošlej miestnosti skončil
		}
		S.restorePos = scrollPos[id] && !scrollPos[id].b ? scrollPos[id] : null;
		S.newBelow = 0;
		var r = roomById(id);
		// 0.77.0: neprečítané – čiara Nové správy pred prvou z nich (namiesto návratu na posledné miesto)
		S.unreadRd = r && S.me && !S.me.guest && r.unread > 0 && r.rd > 0 && id !== S.room ? r.rd : 0;
		S.unreadN = S.unreadRd ? r.unread : 0;
		if (S.unreadRd) {
			S.restorePos = null;
		}
		S.set = false;
		foot.style.display = '';
		S.room = id;
		S.last = 0;
		S.lastPrev = null;
		S.first = 0; // najstaršia načítaná správa (staršie sa dotiahnu pri rolovaní hore)
		S.guestCut = false;
		S.more = false;
		S.olderBusy = false;
		S.olderSeq = (S.olderSeq || 0) + 1;
		store.set('room', String(id));
		headTitle.textContent = r ? (r.kind === 'channel' ? (r.icon || '#') + ' ' : '') + r.name : 'Chat';
		backBtn.style.visibility = 'visible'; backBtn.style.display = '';
		infoBtn.style.display = r && (r.kind !== 'room' || (S.me && !S.me.guest)) ? '' : 'none';
		findBtn.style.display = r && !r.e2ee ? '' : 'none';
		syncBell();
		Call.sync();
		if (APP) {
			root.classList.remove('side-open');
			renderRooms();
		}
		body.innerHTML = '';
		msgList = el('div', 'myc-msgs');
		// po otvorení miestnosti drží zoznam dole, kým sa dotiahnu obrázky, náhľady a smajlíky (kým nezačneš rolovať hore)
		S.stuck = true;
		S.stickAt = Date.now();
		S.lastTop = 0;
		if (window.ResizeObserver) {
			if (S.stickRO) {
				S.stickRO.disconnect();
			}
			S.stickRO = new ResizeObserver(function () {
				if (S.stuck && !S.set) {
					body.scrollTop = body.scrollHeight;
				}
			});
			S.stickRO.observe(msgList);
		}
		msgList.setAttribute('role', 'log');
		msgList.setAttribute('aria-live', 'polite');
		msgList.setAttribute('aria-label', 'Správy');
		if (r && r.e2ee) {
			body.appendChild(el('div', 'myc-secret', r.kind === 'room' ? '🔐 Šifrovaná miestnosť: správy prečítajú len prihlásení, ktorí miestnosť už otvorili, a to v svojich prehliadačoch; server ani správca nie. Kto príde neskôr, dostane kľúče starších správ od člena, ktorý je online. Prílohy tu zatiaľ nie sú podporované.' : '🔐 Šifrovaná komunikácia: správy prečítajú len členovia v svojich prehliadačoch, server ani správca nie. Prílohy tu zatiaľ nie sú podporované.'));
			E2E.ensure();
		}
		if (r && r.age && !r.ageOk) {
			// 0.99.0: Vtip dňa – pred vstupom overenie veku 18+ (len prihlásení)
			var ag = el('div', 'myc-agegate');
			ag.innerHTML = '<div class="i" aria-hidden="true">🔞</div><b>Overenie veku</b><p>V miestnosti sú vtipy zo sveta bez cenzúry – čierny humor, vtipy pre dospelých a vtipy, ktoré môžu niekoho uraziť. Vstup len pre osoby staršie ako 18 rokov.</p>' +
				(S.me && !S.me.guest ? '<label><input type="checkbox"> Potvrdzujem, že mám viac ako 18 rokov a chcem vstúpiť.</label><button type="button" class="myc-btn" disabled>Vstúpiť do miestnosti</button>' : '<a class="myc-btn" href="' + C.login + '">Prihlásiť sa</a>');
			var agc = ag.querySelector('input'), agb = ag.querySelector('button');
			if (agc && agb) {
				agc.addEventListener('change', function () { agb.disabled = !agc.checked; });
				agb.addEventListener('click', function () {
					agb.disabled = true;
					api('age', { method: 'POST', body: {} }).then(function () {
						r.ageOk = true;
						openRoom(r.id);
					}).catch(function (e) { agb.disabled = false; toast(e.message || 'Nepodarilo sa.'); });
				});
			}
			body.appendChild(ag);
			foot.style.display = 'none';
			return;
		}
		if (r && r.onair !== undefined && S.me && S.me.admin) {
			body.appendChild(onairBar(r));
		}
		if (r && r.secret) {
			body.appendChild(el('div', 'myc-secret', '⏳ Tajná komunikácia: správy sa zo servera zmažú po ' + keepText(r.keep) + '.'));
		}
		if (r && r.ro && r.kind !== 'room' && r.role !== 'owner' && r.role !== 'mod') {
			body.appendChild(el('div', 'myc-secret', '📢 Do tohto kanála píše len zakladateľ a moderátori.'));
		}
		var oldMo = root.querySelector('.myc-rulesmo');
		if (oldMo) {
			oldMo.remove();
		}
		if (r && (r.kind === 'channel' || r.kind === 'room') && r.rules && r.rules.length && S.me && !S.me.guest) {
			rulesCard(r);
		}
		if (r && r.pins > 0) {
			pinBar(r);
		}
		if (r && r.kind === 'channel' && r.jrCount > 0) {
			var jb0 = el('div', 'myc-reqbar');
			var jt0 = el('div', 't');
			jt0.appendChild(el('b', '', '✋ Žiadosti o vstup: ' + r.jrCount));
			jb0.appendChild(jt0);
			vBtn(jb0, 'Vybaviť', '', function () {
				openInfo(r.id);
			});
			body.appendChild(jb0);
		}
		msgList.appendChild(el('div', 'myc-empty', 'Načítavam…'));
		body.appendChild(msgList);
		renderComposer();
		if (r && r.kind === 'dm' && (r.req || r.spam)) {
			reqBar(r);
		}
		poll(true);
	};
	// pripnuté správy navrchu miestnosti: zbalené (najnovšia), klik rozbalí zoznam; klik na správu ju ukáže
	// LIVE (0.89.0): pásik pre správcu – spustiť / ukončiť
	var onairBar = function (r) {
		var w = el('div', 'myc-onairbar');
		var t = el('span');
		var b = el('button', 'myc-btn');
		b.type = 'button';
		var sync = function () {
			w.classList.toggle('on', !!r.onair);
			t.textContent = r.onair ? '🔴 LIVE beží – miestnosť vidia všetci, aj neprihlásení.' : '⏹ LIVE je vypnuté – miestnosť vidíš len ty.';
			b.textContent = r.onair ? 'Ukončiť LIVE a vyhodiť všetkých' : 'Spustiť LIVE';
		};
		b.addEventListener('click', function () {
			b.disabled = true;
			api('onair', { method: 'POST', body: { on: r.onair ? 0 : 1 } }).then(function (d) {
				r.onair = !!d.on;
				sync();
				renderRooms();
				toast(d.on ? '🔴 LIVE je spustené.' : 'LIVE je ukončené – všetci sú odpojení aj z hlasu.');
			}, function (e) {
				toast(e.message);
			}).then(function () {
				b.disabled = false;
			});
		});
		// odkaz pre OBS (0.90.0): rozbalí sa pod pásikom
		var ob = el('button', 'myc-btn2', '📺 Odkaz pre OBS');
		ob.type = 'button';
		var op = el('div', 'myc-obsp');
		op.hidden = true;
		ob.addEventListener('click', function () {
			op.hidden = !op.hidden;
			if (op.hidden || op.childNodes.length) {
				return;
			}
			var inp = el('input', 'myc-in');
			inp.readOnly = true;
			inp.setAttribute('aria-label', 'Odkaz pre OBS');
			var row = el('div', 'myc-obsr');
			var cp = el('button', 'myc-btn', 'Kopírovať');
			var nw = el('button', 'myc-btn2', 'Nový kľúč');
			var pv = el('a', 'myc-btn2', 'Náhľad');
			cp.type = nw.type = 'button';
			pv.target = '_blank';
			pv.rel = 'noopener';
			var set = function (u) {
				inp.value = u;
				pv.href = u;
			};
			cp.addEventListener('click', function () {
				copyText(inp.value, 'Odkaz pre OBS je skopírovaný.');
			});
			nw.addEventListener('click', function () {
				api('onair/obs', { method: 'POST', body: { new: 1 } }).then(function (d) {
					set(d.url);
					toast('Nový kľúč: starý odkaz už nefunguje, v OBS vlož nový.');
				}, function (e) {
					toast(e.message);
				});
			});
			row.appendChild(cp);
			row.appendChild(pv);
			row.appendChild(nw);
			op.appendChild(inp);
			op.appendChild(row);
			op.appendChild(el('p', 'myc-obsh', 'OBS: Zdroje → + → Prehliadač (Browser) → vlož odkaz, šírka 1920, výška 1080. Pozadie je priehľadné. Na koniec odkazu môžeš pridať: &styl=ticker (bežiaci pás ako news ticker, inak stĺpec správ), &max=8 (počet správ), &zmiz=30 (správa zmizne po 30 s; bez toho nemiznú a staršie sa posúvajú hore), &velkost=24 (písmo v px), &rychlost=90 (rýchlosť tickera), &hlcas=12 (ako dlho ostane zvýraznená správa). Správu zvýrazníš na obraze tlačidlom 📺 pri správe v LIVE.'));
			api('onair/obs').then(function (d) {
				set(d.url);
			}, function (e) {
				toast(e.message);
			});
		});
		w.appendChild(t);
		w.appendChild(b);
		w.appendChild(ob);
		w.appendChild(op);
		sync();
		return w;
	};
	var pinBar = function (r, into) {
		var bx = into || el('div', 'myc-pins');
		if (!into) {
			body.insertBefore(bx, msgList && msgList.parentNode === body ? msgList : null);
		}
		api('rooms/' + r.id + '/pins').then(function (d) {
			bx.innerHTML = '';
			S.pinIds = S.pinIds || {};
			S.pinIds[r.id] = d.pins.map(function (p) {
				return p.id;
			});
			if (!d.pins.length) {
				bx.remove();
				return;
			}
			var top = el('button', 'top');
			top.type = 'button';
			top.appendChild(el('b', '', '📌 Pripnuté' + (d.pins.length > 1 ? ' (' + d.pins.length + ')' : '')));
			top.appendChild(el('span', '', d.pins[0].e2e ? '🔐 Šifrovaná správa' : d.pins[0].user.name + ': ' + snip(d.pins[0].text)));
			top.appendChild(el('i', '', '▾'));
			bx.appendChild(top);
			var list = el('div', 'list');
			d.pins.forEach(function (p) {
				var it = el('div', 'it');
				var hd = el('div', 'h');
				hd.appendChild(avatarEl({ name: p.user.name, av: p.user.av }, 'myc-av'));
				hd.appendChild(el('b', '', p.user.name));
				hd.appendChild(el('span', 'tm', new Date(p.t * 1000).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })));
				if (d.canPin) {
					var ub = el('button', 'myc-mini', 'Odopnúť');
					ub.type = 'button';
					ub.addEventListener('click', function (e) {
						e.stopPropagation();
						api('messages/' + p.id + '/pin', { method: 'POST', body: { on: 0 } }).then(function () {
							toast('Správa je odopnutá.');
							pinBar(r, bx);
						}, function (er) {
							toast(er.message);
						});
					});
					hd.appendChild(ub);
				}
				it.appendChild(hd);
				var tx = el('div', 'x');
				if (p.e2e) {
					tx.textContent = '🔐 Šifrovaná správa (ukáže sa v rozhovore)';
				} else {
					fillText(tx, p.text);
				}
				it.appendChild(tx);
				it.addEventListener('click', function (e) {
					if (e.target.closest('a, button')) {
						return;
					}
					findMsg(p.id).then(function (n) {
						if (n) {
							bx.classList.remove('open');
							n.scrollIntoView({ block: 'center', behavior: 'smooth' });
							n.classList.add('myc-flash');
							setTimeout(function () {
								n.classList.remove('myc-flash');
							}, 1600);
						} else {
							toast('Správu sa nepodarilo nájsť v histórii. Skús 🔍 Hľadať.');
						}
					});
				});
				list.appendChild(it);
			});
			bx.appendChild(list);
			top.addEventListener('click', function () {
				bx.classList.toggle('open');
			});
		}, function () {
			bx.remove();
		});
	};
	var togglePin = function (m) {
		api('messages/' + m.id + '/pin', { method: 'POST', body: {} }).then(function (d) {
			toast(d.pinned ? '📌 Správa je pripnutá navrchu.' : 'Správa je odopnutá.');
			var r = roomById(S.room);
			if (r) {
				r.pins = d.pins.length;
				var old = body.querySelector('.myc-pins');
				if (old) {
					pinBar(r, old);
				} else if (d.pins.length) {
					pinBar(r);
				}
			}
		}, function (er) {
			toast(er.message);
		});
	};
	// pravidlá kanála navrchu; kto ich ešte neodsúhlasil, má tlačidlo Súhlasím (inak nemôže písať)
	S.rulesAsked = {};
	var rulesCard = function (r) {
		var kw = r.kind === 'room' ? 'miestnosti' : 'kanála';
		var bx = el('details', 'myc-rules' + (r.rulesNeed ? ' need' : ''));
		bx.open = !!r.rulesNeed;
		bx.appendChild(el('summary', '', '📜 Pravidlá ' + kw + (r.rulesNeed ? ' – pred písaním ich odsúhlas' : '')));
		var ol = el('ol');
		r.rules.forEach(function (x) {
			ol.appendChild(el('li', '', x));
		});
		bx.appendChild(ol);
		if (r.rulesNeed) {
			var b = el('button', 'myc-btn', 'Súhlasím s pravidlami');
			b.type = 'button';
			b.addEventListener('click', function () {
				b.disabled = true;
				api('channels/' + r.id + '/rules/agree', { method: 'POST' }).then(function (d) {
					var i = S.rooms.indexOf(r);
					if (i >= 0 && d.room) {
						S.rooms[i] = d.room;
					}
					r.rulesNeed = false;
					bx.classList.remove('need');
					bx.open = false;
					bx.firstChild.textContent = '📜 Pravidlá ' + kw;
					b.remove();
					var mo = root.querySelector('.myc-rulesmo');
					if (mo) {
						mo.remove();
					}
					toast('Ďakujeme, môžeš písať.');
				}, function (e) {
					b.disabled = false;
					toast(e.message);
				});
			});
			bx.appendChild(b);
			// 0.79.0: pri prvom vstupe (v tejto návšteve) okno s pravidlami
			if (!S.rulesAsked[r.id]) {
				S.rulesAsked[r.id] = 1;
				var mo = el('div', 'myc-rulesmo');
				var pn = el('div', 'p');
				pn.setAttribute('role', 'dialog');
				pn.setAttribute('aria-modal', 'true');
				var h = el('h3');
				h.textContent = '📜 Pravidlá: ' + r.name;
				pn.appendChild(h);
				pn.appendChild(el('p', 'myc-hint', 'Pred prvou správou v tejto ' + (r.kind === 'room' ? 'miestnosti' : 'kanáli') + ' si prečítaj a odsúhlas pravidlá. Čítať môžeš aj bez súhlasu.'));
				var ol2 = el('ol');
				r.rules.forEach(function (x) {
					var li = el('li');
					li.textContent = x;
					ol2.appendChild(li);
				});
				pn.appendChild(ol2);
				var br = el('div', 'bar');
				var ok = el('button', 'myc-btn', 'Súhlasím');
				ok.type = 'button';
				ok.addEventListener('click', function () {
					b.click();
				});
				var later = el('button', 'myc-btn myc-btn2', 'Len si pozriem');
				later.type = 'button';
				later.addEventListener('click', function () {
					mo.remove();
				});
				br.appendChild(later);
				br.appendChild(ok);
				pn.appendChild(br);
				mo.appendChild(pn);
				mo.addEventListener('click', function (e) {
					if (e.target === mo) {
						mo.remove();
					}
				});
				root.appendChild(mo);
				setTimeout(function () {
					ok.focus();
				}, 50);
			}
		}
		body.appendChild(bx);
	};
	// žiadosť o správu od neznámeho: Prijať / Odmietnuť / Zablokovať (kým neprijmeš, nič ťa neupozorní)
	var reqBar = function (r) {
		var bx = el('div', 'myc-reqbar');
		var nm = r.other ? r.other.name : r.name;
		var tx = el('div', 't');
		tx.appendChild(el('b', '', ''));
		tx.firstChild.textContent = r.spam ? '⚠️ Možný spam od ' + nm + (r.spamWhy ? ' (' + r.spamWhy + ')' : '') : nm + ' ti chce napísať.';
		tx.appendChild(el('small', '', r.spam ? 'Chat túto správu odložil do Spamu. Neotváraj odkazy od ľudí, ktorých nepoznáš. Kým nepovieš, že to nie je spam, nepríde ti od neho zvuk, notifikácia ani e-mail.' : 'Nie ste priatelia a doteraz ste si nepísali. Kým žiadosť neprijmeš, nepríde ti od neho zvuk, notifikácia ani e-mail. Ak odpíšeš, žiadosť sa prijme sama.'));
		bx.appendChild(tx);
		var act = function (doIt, label, cls) {
			var b = el('button', 'myc-btn' + (cls ? ' ' + cls : ''), label);
			b.type = 'button';
			b.addEventListener('click', function () {
				b.disabled = true;
				api('dm/' + r.id + '/req', { method: 'POST', body: { do: doIt } }).then(function (d) {
					if (d.blocks && S.me) {
						S.me.blocks = d.blocks;
					}
					var i = S.rooms.indexOf(r);
					if (i >= 0 && d.room) {
						S.rooms[i] = d.room;
					}
					bx.remove();
					if (doIt === 'accept' || doIt === 'notspam') {
						toast(doIt === 'notspam' ? 'Rozhovor s ' + nm + ' je späť medzi súkromnými.' : 'Žiadosť je prijatá, ' + nm + ' je teraz medzi tvojimi rozhovormi.');
						renderRooms();
					} else {
						toast(doIt === 'block' ? nm + ' je zablokovaný.' : 'Žiadosť je odmietnutá a rozhovor skrytý.');
						var nx = S.rooms.filter(function (x) {
							return !x.hid && x.kind === 'room';
						})[0];
						if (nx) {
							openRoom(nx.id);
						} else {
							renderRooms();
						}
					}
				}, function (e) {
					b.disabled = false;
					toast(e.message);
				});
			});
			bx.appendChild(b);
		};
		if (r.spam) {
			act('notspam', '✓ Nie je to spam');
			act('decline', 'Odstrániť', 'myc-btn2');
		} else {
			act('accept', '✓ Prijať');
			act('decline', 'Odmietnuť', 'myc-btn2');
		}
		act('block', '🚫 Zablokovať', 'myc-btn2');
		body.insertBefore(bx, msgList);
	};
	// Nastavenia a môj účet (ozubené koliesko): meno, fotka, stav, písmo, farba, veľkosť, zvuk, upozornenia, súkromie
	// Sprievodca chatom (0.83.0): nový účet pri prvom otvorení chatu, inak Nastavenia → Sprievodca.
	// Každý krok sa ukladá hneď (prefs), zmeny vzhľadu vidno hneď v chate za oknom.
	var Onb = {
		asked: false,
		box: null,
		done: function () {
			C.onb = false;
			api('onb', { method: 'POST', body: {} }).catch(function () {});
		},
		close: function () {
			if (Onb.box) {
				Onb.box.remove();
				Onb.box = null;
			}
			document.removeEventListener('keydown', Onb.key, true);
		},
		key: function (e) {
			if (e.key === 'Escape' && Onb.box) {
				e.preventDefault();
				Onb.done();
				Onb.close();
			}
		},
		open: function () {
			if (!S.me || S.me.guest || Onb.box) {
				return;
			}
			var ov = el('div', 'myc-onb');
			var pn = el('div', 'myc-onbp');
			pn.setAttribute('role', 'dialog');
			pn.setAttribute('aria-modal', 'true');
			pn.setAttribute('aria-label', 'Sprievodca chatom');
			ov.appendChild(pn);
			pn.appendChild(el('div', 'myc-empty', 'Načítavam…'));
			root.appendChild(ov);
			Onb.box = ov;
			document.addEventListener('keydown', Onb.key, true);
			api('prefs').then(function (d) {
				if (Onb.box === ov) {
					Onb.build(pn, d);
				}
			}, function (e) {
				Onb.close();
				toast(e.message);
			});
		},
		build: function (pn, d) {
			var P = JSON.parse(JSON.stringify(d.prefs || {}));
			var tmr = {};
			var save = function (o, now) {
				Object.keys(o).forEach(function (k) {
					P[k] = o[k];
				});
				if (S.me && S.me.prefs) {
					Object.keys(o).forEach(function (k) {
						S.me.prefs[k] = o[k];
					});
				}
				applySize();
				var key = Object.keys(o).join(',');
				clearTimeout(tmr[key]);
				tmr[key] = setTimeout(function () {
					api('prefs', { method: 'POST', body: o }).then(function (r) {
						afterPrefs(r);
						d.name = r.name;
						d.av = r.av;
						if (o.favs) {
							renderRooms();
						}
					}, function (e) {
						toast(e.message);
					});
				}, now ? 0 : 400);
			};
			var chipRow = function (opts, val, pick, multi) {
				var w = el('div', 'myc-chips');
				opts.forEach(function (o) {
					var on = multi ? val.indexOf(o[0]) >= 0 : o[0] === val;
					var b = el('button', 'myc-chip' + (on ? ' on' : ''));
					b.type = 'button';
					b.textContent = o[1];
					if (o[2]) {
						b.style.cssText = o[2];
					}
					b.addEventListener('click', function () {
						if (multi) {
							if (pick(o[0], !b.classList.contains('on')) !== false) {
								b.classList.toggle('on');
							}
							return;
						}
						w.querySelectorAll('.myc-chip').forEach(function (x) {
							x.classList.remove('on');
						});
						b.classList.add('on');
						pick(o[0]);
					});
					w.appendChild(b);
				});
				return w;
			};
			var field = function (box, label, hint, ctl) {
				var f = el('div', 'myc-onbf');
				var lb = el('b');
				lb.textContent = label;
				f.appendChild(lb);
				if (hint) {
					var h = el('small');
					h.textContent = hint;
					f.appendChild(h);
				}
				f.appendChild(ctl);
				box.appendChild(f);
				return f;
			};
			var tog = function (key, label) {
				var l = el('label', 'myc-onbt');
				var i = el('input');
				i.type = 'checkbox';
				i.checked = !!+P[key];
				i.addEventListener('change', function () {
					var o = {};
					o[key] = i.checked ? 1 : 0;
					save(o, true);
				});
				l.appendChild(i);
				var sp = el('span');
				sp.textContent = label;
				l.appendChild(sp);
				return l;
			};
			var prevBox = null;
			var drawPrev = function () {
				if (!prevBox) {
					return;
				}
				prevBox.innerHTML = '';
				var n = msgNode({ id: 0, t: Math.floor(Date.now() / 1000), text: 'Ahoj všetci, som tu nový 👋', mine: false, noView: true, user: { id: -1, name: P.nick || d.account, av: P.av === 'upload' ? P.avurl : P.av === 'account' ? d.accAv : '', c: P.color, f: P.font === 'system' ? '' : P.font, st: '' } }, null);
				n.querySelectorAll('.act').forEach(function (z) {
					z.remove();
				});
				prevBox.appendChild(n);
			};
			var first = (C.user && C.user.name ? String(C.user.name).split(' ')[0] : '') || d.account;
			var STEPS = [
				{ ic: '👋', t: 'Vitaj v Hedlajner Chate' + (first ? ', ' + first : '') + '!', b: function (box) {
					box.appendChild(el('p', 'myc-onbl', 'Nastavíme ti chat v pár krokoch. Každý krok môžeš preskočiť a všetko neskôr zmeniť v Nastaveniach.'));
					var ul = el('ul', 'myc-onbfeat');
					[['💬', 'Miestnosti a kanály', 'Spoločnosť, správy, šport, snooker aj vlastné kanály s priateľmi.'], ['🔐', 'Súkromné a šifrované rozhovory', 'Šifrované správy prečíta len príjemca, ani server nie.'], ['📞', 'Hovory, udalosti a ankety', 'Hlas, video, zdieľanie obrazovky, 📅 udalosti a 📊 ankety.']].forEach(function (x) {
						var li = el('li');
						li.appendChild(el('span', 'i', x[0]));
						var tt = el('div');
						tt.appendChild(el('b', '', x[1]));
						tt.appendChild(el('small', '', x[2]));
						li.appendChild(tt);
						ul.appendChild(li);
					});
					box.appendChild(ul);
				} },
				{ ic: '🙂', t: 'Ty v chate', b: function (box) {
					prevBox = el('div', 'myc-prev myc-onbprev');
					box.appendChild(prevBox);
					var ni = el('input', 'myc-in');
					ni.maxLength = 30;
					ni.value = P.nick || '';
					ni.placeholder = d.account;
					ni.addEventListener('input', function () {
						P.nick = ni.value.trim();
						drawPrev();
						save({ nick: ni.value.trim() });
					});
					if (d.nickLock) {
						ni.disabled = true;
					}
					field(box, 'Meno v chate', d.nickLock ? 'Ďalšia zmena mena od ' + d.nickLock + ' (raz za 60 dní).' : 'Prázdne = meno z účtu (' + d.account + '). Meno sa dá zmeniť len raz za 60 dní.', ni);
					var avW = el('div', 'myc-onbav');
					var avF = el('input');
					avF.type = 'file';
					avF.accept = 'image/jpeg,image/png,image/webp,image/gif';
					avF.hidden = true;
					avF.addEventListener('change', function () {
						if (!avF.files[0]) {
							return;
						}
						var fd = new FormData();
						fd.append('file', avF.files[0]);
						toast('Nahrávam fotku…');
						api('avatar', { method: 'POST', body: fd }).then(function (r) {
							P.av = 'upload';
							P.avurl = r.prefs.avurl;
							afterPrefs(r);
							drawPrev();
							toast('Fotka je uložená.');
						}, function (e) {
							toast(e.message);
						});
						avF.value = '';
					});
					avW.appendChild(chipRow([['initials', '🔤 Iniciály'], ['account', '👤 Z účtu'], ['upload', '📷 Nahrať fotku']], P.av || 'initials', function (v) {
						if (v === 'upload' && !P.avurl) {
							avF.click();
							return;
						}
						P.av = v;
						drawPrev();
						save({ av: v }, true);
					}));
					avW.appendChild(avF);
					field(box, 'Fotka', '', avW);
					var sw = el('div', 'myc-sw');
					(d.colors || []).forEach(function (cl) {
						var b = el('button', 'myc-swc' + (cl === (P.color || '') ? ' on' : ''));
						b.type = 'button';
						b.title = cl || 'Predvolená';
						b.style.background = cl || 'linear-gradient(135deg,#ededed 50%,#555 50%)';
						b.addEventListener('click', function () {
							sw.querySelectorAll('.myc-swc').forEach(function (z) {
								z.classList.remove('on');
							});
							b.classList.add('on');
							P.color = cl;
							drawPrev();
							save({ color: cl }, true);
						});
						sw.appendChild(b);
					});
					field(box, 'Farba tvojich správ', 'Vidia ju všetci.', sw);
					field(box, 'Písmo tvojich správ', '', chipRow(Object.keys(d.fonts || {}).map(function (k) {
						return [k, d.fonts[k][0], 'font-family:' + d.fonts[k][1]];
					}), P.font || 'system', function (v) {
						P.font = v;
						drawPrev();
						save({ font: v }, true);
					}));
					drawPrev();
				} },
				{ ic: '🎨', t: 'Vzhľad', b: function (box) {
					box.appendChild(el('p', 'myc-onbl', 'Zmeny vidíš hneď v chate za oknom. Platia len pre teba.'));
					field(box, 'Téma', '', chipRow([['dark', '🌙 Tmavá'], ['light', '☀️ Svetlá'], ['black', '⚫ Čierna'], ['auto', '🖥️ Podľa zariadenia']], P.theme || 'dark', function (v) {
						save({ theme: v }, true);
					}));
					if (APP) {
						var bgW = el('div');
						var sw2 = el('div', 'myc-sw');
						var cols = ['#3b6fd8', '#7c4dff', '#d6336c', '#e8590c', '#f2b705', '#2f9e44', '#0c8599', '#495057'];
						var mark = function () {
							sw2.querySelectorAll('.myc-swc').forEach(function (b) {
								b.classList.toggle('on', P.bg === 'grad' && b.dataset.c === P.bgcol);
							});
							sw2.style.display = P.bg === 'grad' ? '' : 'none';
						};
						cols.forEach(function (c) {
							var b = el('button', 'myc-swc');
							b.type = 'button';
							b.dataset.c = c;
							b.style.background = bgGrad(c);
							b.addEventListener('click', function () {
								save({ bg: 'grad', bgcol: c }, true);
								mark();
							});
							sw2.appendChild(b);
						});
						bgW.appendChild(chipRow([['day', '🖼️ Obrázok dňa'], ['grad', '🌈 Farebný gradient']], P.bg === 'grad' ? 'grad' : 'day', function (v) {
							save(v === 'grad' ? { bg: 'grad', bgcol: P.bgcol || '#3b6fd8' } : { bg: 'day' }, true);
							mark();
						}));
						bgW.appendChild(sw2);
						mark();
						field(box, 'Pozadie', 'Vlastný obrázok si nahráš v Nastaveniach → Vzhľad.', bgW);
					}
					field(box, 'Veľkosť písma', '', chipRow([['s', 'Menšie'], ['m', 'Normálne'], ['l', 'Väčšie']], P.size || 'm', function (v) {
						save({ size: v }, true);
					}));
					field(box, 'Hustota správ', '', chipRow([['cozy', 'Vzdušné'], ['normal', 'Normálne'], ['compact', 'Kompaktné']], P.density || 'normal', function (v) {
						save({ density: v }, true);
					}));
				} },
				{ ic: '⭐', t: 'Čo ťa zaujíma?', b: function (box) {
					box.appendChild(el('p', 'myc-onbl', 'Vyber miestnosti, ktoré chceš mať navrchu zoznamu, a záujmy do svojho profilu.'));
					var favs = (P.favs || []).map(Number);
					var rooms = S.rooms.filter(function (r) {
						return r.kind === 'room' && !r.e2ee && ['general', 'club', 'society', 'news', 'snooker', 'trains', 'planes'].indexOf(r.grp) >= 0;
					});
					['club', 'society', 'news', 'general', 'snooker', 'trains', 'planes'].forEach(function (g) {
						var list = rooms.filter(function (r) {
							return r.grp === g;
						});
						if (!list.length) {
							return;
						}
						field(box, GRP[g] || g, '', chipRow(list.map(function (r) {
							return [r.id, slugIcon(r) + ' ' + r.name];
						}), favs, function (id, on) {
							favs = favs.filter(function (x) {
								return x !== id;
							});
							if (on) {
								favs.push(id);
							}
							save({ favs: favs.slice() });
						}, true));
					});
					var tags = (P.tags || []).slice();
					var tl = d.tagList || {};
					field(box, 'Moje záujmy (do profilu, najviac 6)', '', chipRow(Object.keys(tl).map(function (k) {
						return [k, tl[k]];
					}), tags, function (k, on) {
						if (on && tags.length >= 6) {
							toast('Najviac 6 záujmov.');
							return false;
						}
						tags = tags.filter(function (x) {
							return x !== k;
						});
						if (on) {
							tags.push(k);
						}
						save({ tags: tags.slice() });
					}, true));
					var ml = el('label', 'myc-onbt');
					var mi = el('input');
					mi.type = 'checkbox';
					mi.addEventListener('change', function () {
						var others = rooms.filter(function (r) {
							return (r.grp === 'society' || r.grp === 'news') && favs.indexOf(r.id) < 0;
						}).map(function (r) {
							return r.id;
						});
						var mu = ((S.me.prefs && S.me.prefs.mutes) || []).map(Number).filter(function (x) {
							return others.indexOf(x) < 0;
						});
						save({ mutes: mi.checked ? mu.concat(others) : mu }, true);
					});
					ml.appendChild(mi);
					ml.appendChild(el('span', '', 'Ostatné miestnosti v Spoločnosti a Správach stlmiť (bez počítadla a zvuku; zrušíš v Nastaveniach → Upozornenia z miestností)'));
					box.appendChild(ml);
				} },
				{ ic: '🔔', t: 'Upozornenia', b: function (box) {
					var nb = el('button', 'myc-btn', '🔔 Zapnúť upozornenia');
					nb.type = 'button';
					var nst = el('small', 'myc-onbok');
					var granted = window.Notification && Notification.permission === 'granted';
					if (granted && +P.notify && !(C.vapid && PWA.ok())) {
						nb.textContent = '✅ Upozornenia sú zapnuté';
					}
					if (C.vapid && PWA.ok()) {
						// 1.0.23: „zapnuté“ len ak má odber práve toto zariadenie (nie len účet)
						PWA.sub().then(function (s) {
							nb.textContent = s && granted ? '✅ Upozornenia sú zapnuté na tomto zariadení' : '🔔 Zapnúť upozornenia na tomto zariadení';
						});
					}
					nb.addEventListener('click', function () {
						if (!window.Notification) {
							toast('Tento prehliadač upozornenia nepodporuje.');
							return;
						}
						var go = C.vapid && PWA.ok() ? PWA.on() : Notification.requestPermission().then(function (p) {
							if (p !== 'granted') {
								throw new Error('Prehliadač upozornenia nepovolil. Povolíš ich v nastaveniach stránky (ikona zámku pri adrese).');
							}
							return '🔔 Upozornenia sú zapnuté.';
						});
						go.then(function (msg) {
							save({ notify: 1 }, true);
							nb.textContent = '✅ Upozornenia sú zapnuté';
							nst.textContent = msg || '';
						}, function (e) {
							toast(e.message);
						});
					});
					var nw = el('div');
					nw.appendChild(nb);
					nw.appendChild(nst);
					field(box, 'Na tomto zariadení', 'Dáme ti vedieť o súkromnej správe, @zmienke alebo odpovedi, aj keď je chat zatvorený.', nw);
					var tw = el('div', 'myc-onbtg');
					tw.appendChild(tog('sound', 'Zvuky v chate'));
					tw.appendChild(tog('mail_pm', 'E-mail o novej súkromnej správe, keď nie som online (najviac raz za deň)'));
					tw.appendChild(tog('mail_mention', 'E-mail, keď ma niekto spomenie @menom'));
					tw.appendChild(tog('quiet', 'Tichý čas ' + (P.quiet_from || '22:00') + ' – ' + (P.quiet_to || '07:00') + ' (bez zvukov a upozornení, hovor zvoní)'));
					field(box, 'Zvuky a e-maily', '', tw);
					if (window.matchMedia('(pointer: coarse)').matches || PWA.prompt) {
						var ib = el('button', 'myc-btn myc-btn2', '📲 Pridať chat na plochu');
						ib.type = 'button';
						ib.addEventListener('click', function () {
							PWA.install();
						});
						field(box, 'Aplikácia', 'Chat ako aplikácia na ploche telefónu: otvorí sa na celú obrazovku a upozornenia chodia spoľahlivejšie.', ib);
					}
				} },
				{ ic: '🔒', t: 'Súkromie', b: function (box) {
					field(box, 'Kto mi môže písať súkromne', '', chipRow([['all', 'Všetci (aj hostia)'], ['users', 'Len prihlásení'], ['none', 'Nikto']], P.pm || 'all', function (v) {
						save({ pm: v }, true);
					}));
					field(box, 'Kto vidí môj profil', 'Ostatní uvidia vždy meno a fotku.', chipRow([['all', '🌐 Všetci'], ['users', '👤 Prihlásení'], ['friends', '🤝 Len priatelia']], P.prof_vis || 'all', function (v) {
						save({ prof_vis: v }, true);
					}));
					field(box, 'Môj stav', 'Neviditeľný = ostatní ťa neuvidia online.', chipRow([['online', '🟢 Online'], ['invisible', '👻 Neviditeľný']], P.status === 'invisible' ? 'invisible' : 'online', function (v) {
						save({ status: v }, true);
					}));
					var tw = el('div', 'myc-onbtg');
					tw.appendChild(tog('show_seen', 'Ukazovať, kedy som bol naposledy v chate'));
					tw.appendChild(tog('req', 'Prvá správa od neznámeho príde ako žiadosť (bez zvuku)'));
					field(box, 'Ďalšie', '', tw);
				} },
				{ ic: '🎉', t: 'Hotovo!', b: function (box) {
					box.appendChild(el('p', 'myc-onbl', 'Chat je nastavený. Pár tipov na začiatok:'));
					var ul = el('ul', 'myc-onbfeat');
					[['✍️', 'Formátovanie', '*tučné*, _kurzíva_, ||spoiler|| – alebo označ text a klikni na B / I.'], ['@', 'Zmienky', 'Napíš @ a meno – človek dostane upozornenie.'], ['📅', 'Udalosti a ankety', 'Tlačidlami 📅 a 📊 pri písaní naplánuješ stretnutie alebo hlasovanie.']].forEach(function (x) {
						var li = el('li');
						li.appendChild(el('span', 'i', x[0]));
						var tt = el('div');
						tt.appendChild(el('b', '', x[1]));
						var sm = el('small');
						sm.textContent = x[2];
						tt.appendChild(sm);
						li.appendChild(tt);
						ul.appendChild(li);
					});
					box.appendChild(ul);
					var bw = el('div', 'myc-onbgo');
					var go = function (label, fn) {
						var b = el('button', 'myc-btn myc-btn2');
						b.textContent = label;
						b.type = 'button';
						b.addEventListener('click', function () {
							Onb.done();
							Onb.close();
							fn();
						});
						bw.appendChild(b);
					};
					var bySlug = function (sl) {
						return S.rooms.filter(function (r) {
							return r.slug === sl;
						})[0];
					};
					if (bySlug('tema-dna')) {
						go('🗞️ Včerajšia téma', function () {
							openRoom(bySlug('tema-dna').id);
						});
					}
					var gen = S.rooms.filter(function (r) {
						return r.kind === 'room' && r.grp === 'general';
					})[0];
					if (gen) {
						go('💬 Napísať do ' + gen.name, function () {
							openRoom(gen.id);
						});
					}
					go('⚙️ Nastavenia', function () {
						openSettings();
					});
					box.appendChild(bw);
				} },
			];
			var cur = 0;
			var draw = function () {
				pn.innerHTML = '';
				prevBox = null;
				var top = el('div', 'myc-onbh');
				var dots = el('div', 'myc-onbdots');
				STEPS.forEach(function (st, i) {
					var dt = el('button', 'd' + (i === cur ? ' on' : i < cur ? ' past' : ''));
					dt.type = 'button';
					dt.title = st.t;
					dt.setAttribute('aria-label', 'Krok ' + (i + 1) + ': ' + st.t);
					dt.addEventListener('click', function () {
						cur = i;
						draw();
					});
					dots.appendChild(dt);
				});
				top.appendChild(dots);
				var x = el('button', 'myc-onbx', '✕');
				x.type = 'button';
				x.title = 'Zavrieť sprievodcu';
				x.setAttribute('aria-label', 'Zavrieť sprievodcu');
				x.addEventListener('click', function () {
					Onb.done();
					Onb.close();
				});
				top.appendChild(x);
				pn.appendChild(top);
				var st = STEPS[cur];
				var hd = el('div', 'myc-onbt1');
				hd.appendChild(el('span', 'ic', st.ic));
				var h = el('h2');
				h.textContent = st.t;
				hd.appendChild(h);
				pn.appendChild(hd);
				var box = el('div', 'myc-onbb');
				st.b(box);
				pn.appendChild(box);
				var ft = el('div', 'myc-onbft');
				ft.appendChild(el('span', 'n', (cur + 1) + ' / ' + STEPS.length));
				if (cur > 0 && cur < STEPS.length - 1) {
					var bk = el('button', 'myc-btn myc-btn2', 'Späť');
					bk.type = 'button';
					bk.addEventListener('click', function () {
						cur--;
						draw();
					});
					ft.appendChild(bk);
				}
				if (cur === 0) {
					var sk = el('button', 'myc-btn myc-btn2', 'Preskočiť');
					sk.type = 'button';
					sk.addEventListener('click', function () {
						Onb.done();
						Onb.close();
						toast('Sprievodcu spustíš kedykoľvek v Nastaveniach → Sprievodca.');
					});
					ft.appendChild(sk);
				} else if (cur < STEPS.length - 1) {
					var sk2 = el('button', 'myc-btn myc-btn2 skip', 'Preskočiť krok');
					sk2.type = 'button';
					sk2.addEventListener('click', function () {
						cur++;
						draw();
					});
					ft.appendChild(sk2);
				}
				var nx = el('button', 'myc-btn', cur === 0 ? 'Poďme na to →' : cur === STEPS.length - 1 ? 'Začať chatovať' : 'Ďalej →');
				nx.type = 'button';
				nx.addEventListener('click', function () {
					if (cur === STEPS.length - 1) {
						Onb.done();
						Onb.close();
						return;
					}
					cur++;
					draw();
				});
				ft.appendChild(nx);
				pn.appendChild(ft);
				pn.scrollTop = 0;
				box.scrollTop = 0;
				setTimeout(function () {
					nx.focus({ preventScroll: true });
				}, 30);
			};
			draw();
		},
	};
	var openSettings = function () {
		if (!C.user) {
			return;
		}
		if (!S.open) {
			setOpen(true);
		}
		S.set = true;
		downB.classList.remove('on');
		msgList = null;
		headTitle.textContent = 'Nastavenia';
		backBtn.style.visibility = 'visible'; backBtn.style.display = '';
		foot.style.display = 'none';
		root.classList.add('myc-setmode');
		if (APP) {
			// telefón: najprv zoznam záložiek (vysunutý ľavý panel)
			root.classList.toggle('side-open', root.classList.contains('mode-phone'));
		}
		body.innerHTML = '';
		var box = el('div', 'myc-set');
		box.appendChild(el('div', 'myc-empty', 'Načítavam…'));
		body.appendChild(box);
		body.scrollTop = 0;
		api('prefs').then(function (d) {
			if (S.set) {
				renderSettings(box, d);
			}
		}, function (e) {
			box.innerHTML = '';
			box.appendChild(el('div', 'myc-empty', e.message));
		});
	};
	var closeSettings = function () {
		if (S.flushSettings) {
			S.flushSettings();
			S.flushSettings = null;
		}
		WT.close();
		Dev.stopAll();
		S.draftP = null;
		applySize(); // neuložená téma alebo hustota sa vráti
		S.set = false;
		setTimeout(redrawBlk, 0);
		root.classList.remove('myc-setmode', 'side-open');
		if (setNav) {
			setNav.innerHTML = '';
		}
		foot.style.display = '';
		var r = (S.room && roomById(S.room) ? S.room : 0) || (APP && S.rooms[0] && S.rooms[0].id);
		if (r) {
			openRoom(r);
		} else {
			S.room = 0;
			renderRooms();
			poll(true);
		}
	};
	var afterPrefs = function (d) {
		if (S.me && !S.me.guest) {
			S.me.prefs = d.prefs;
			S.me.name = d.name;
			S.me.av = d.av;
		}
		C.user.name = d.name;
		applySize();
		if (d.wst) {
			S.wst = d.wst; // nové meno a stav aj pre „píše…“ a online
			S.wsAnon = false;
			wsClose();
			wsConnect();
		}
	};
	// Nastavenia (0.34.0): záložky vľavo (v aplikácii v ľavom paneli namiesto zoznamu kanálov), obsah vpravo,
	// spoločná lišta Uložiť / Zrušiť pri zmene. Funkcie, ktoré ešte nie sú, majú štítok Čoskoro.
	var setNav; // priradí sa pri zostavení aplikácie (ľavý panel)
	var setNorm = function (s) {
		return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
	};
	var renderSettings = function (box, d) {
		var P = JSON.parse(JSON.stringify(d.prefs));
		S.draftP = P;
		var KEYS = ['nick', 'av', 'status', 'stext', 'bio', 'city', 'tags', 'banner', 'font', 'color', 'size', 'sound', 'snd_pm', 'snd_room', 'notify', 'pm', 'req', 'spam', 'mail_friend', 'mail_pm', 'mail_mention', 'call_mic', 'call_snd', 'scr_q', 'call_ns', 'call_ec', 'call_agc', 'call_ptt', 'cam_prev', 'snd_vol', 'snd_mute', 'snd_join', 'prof_vis', 'friend_req', 'show_seen', 'show_common', 'wt_beep', 'show_act', 'theme', 'density', 'gap', 'link_pv', 'quiet', 'quiet_from', 'quiet_to', 'rx_notify', 'friend_on', 'push_delay', 'art', 'art_cats', 'smile_conv', 'emo_size', 'emo_font', 'emo_tone', 'quick_rx', 'enter_send', 'ttl_def', 'spell', 'img_hide', 'st_until', 'a11y_motion', 'a11y_hc', 'a11y_big', 'a11y_ul', 'a11y_names', 'bg', 'bgcol', 'mview', 'mfont', 'mcolor'];
		var DEF = { nick: '', av: 'initials', status: 'online', stext: '', bio: '', city: '', tags: [], banner: '', font: 'system', color: '', size: 'm', sound: 1, snd_pm: 'site', snd_room: 'site', notify: 0, pm: 'all', req: 1, spam: 'strangers', mail_friend: 1, mail_pm: 1, mail_mention: 1, call_mic: 1, call_snd: 1, scr_q: 'text', call_ns: 1, call_ec: 1, call_agc: 1, call_ptt: 0, cam_prev: 1, snd_vol: 100, snd_mute: 1, snd_join: 1, prof_vis: 'all', friend_req: 'all', show_seen: 1, show_common: 1, wt_beep: 1, show_act: 0, theme: 'dark', density: 'normal', gap: 6, link_pv: 1, quiet: 0, quiet_from: '22:00', quiet_to: '07:00', rx_notify: 'dm', friend_on: 0, push_delay: 0, art: 0, art_cats: [], smile_conv: 1, emo_size: 'm', emo_font: 'noto', emo_tone: '', quick_rx: [], enter_send: 1, ttl_def: 0, spell: 1, img_hide: 'off', st_until: 0, a11y_motion: 'auto', a11y_hc: 0, a11y_big: 0, a11y_ul: 0, a11y_names: 0, bg: 'day', bgcol: '#3b6fd8', mview: 'def', mfont: 'system', mcolor: '' };
		var pick = function (o) {
			var r = {};
			KEYS.forEach(function (k) {
				r[k] = o[k] === undefined ? DEF[k] : o[k];
			});
			return r;
		};
		var saved = JSON.stringify(pick(P));
		box.innerHTML = '';
		box.classList.add('myc-set2');
		var q = '';
		var cur = S.setPage || 'profil';
		// --- ukladanie hneď po zmene (ako Discord): malý stav dole „Ukladám… / ✓ Uložené“
		var bar = el('div', 'myc-savebar myc-auto');
		var barT = el('span', 't', '');
		var retry = el('button', 'myc-btn', 'Skúsiť znova');
		retry.type = 'button';
		retry.style.display = 'none';
		bar.appendChild(barT);
		bar.appendChild(retry);
		var sTmr = 0, hideTmr = 0, saving = false, again = false;
		var status = function (txt, cls) {
			clearTimeout(hideTmr);
			bar.className = 'myc-savebar myc-auto on' + (cls ? ' ' + cls : '');
			barT.textContent = txt;
			retry.style.display = cls === 'err' ? '' : 'none';
			if (cls === 'ok') {
				hideTmr = setTimeout(function () {
					bar.classList.remove('on');
				}, 1600);
			}
		};
		var nickOk = function (n) {
			return !n || (n.length >= 2 && n.length <= 24 && /^[\p{L}\p{N} ._-]+$/u.test(n));
		};
		var doSave = function () {
			clearTimeout(sTmr);
			sTmr = 0;
			if (saving) {
				again = true;
				return;
			}
			var body = pick(P);
			var old = JSON.parse(saved);
			var nickWait = !nickOk(String(body.nick || '').trim());
			if (nickWait) {
				body.nick = old.nick; // nedokončené meno sa uloží, až bude platné
			}
			if (JSON.stringify(body) === saved) {
				if (nickWait) {
					status('Meno v chate: 2 až 24 znakov (písmená, čísla, medzera, bodka, pomlčka).', 'warn');
				}
				return;
			}
			saving = true;
			status('Ukladám…', '');
			api('prefs', { method: 'POST', body: body }).then(function (r) {
				afterPrefs(r);
				d = r;
				saved = JSON.stringify(pick(r.prefs));
				store.set('callMic', +body.call_mic ? '1' : '0');
				store.set('callDeaf', +body.call_snd ? '0' : '1');
				status(nickWait ? '✓ Uložené (meno ešte nie: 2 až 24 znakov)' : '✓ Uložené', nickWait ? 'warn' : 'ok');
				if (APP) {
					poll(true);
				}
			}, function (e) {
				status('Neuložené: ' + e.message, 'err');
			}).then(function () {
				saving = false;
				if (again) {
					again = false;
					doSave();
				}
			});
		};
		retry.addEventListener('click', doSave);
		var touch = function () {
			clearTimeout(sTmr);
			if (JSON.stringify(pick(P)) !== saved) {
				sTmr = setTimeout(doSave, 700);
			}
		};
		// pri zatvorení nastavení alebo skrytí okna sa rozpracovaná zmena uloží hneď
		S.flushSettings = function () {
			if (sTmr) {
				doSave();
			}
		};
		// --- stavebné prvky: karta, riadok, prepínač, voľby, Čoskoro
		var page = el('div', 'myc-setpage');
		var card = function (title, desc) {
			var c = el('section', 'myc-scard');
			if (title) {
				c.appendChild(el('h3', '', title));
			}
			if (desc) {
				c.appendChild(el('p', 'd', desc));
			}
			page.appendChild(c);
			return c;
		};
		var srow = function (c, label, desc, ctl, soon) {
			var r = el('div', 'myc-srow' + (soon ? ' soon' : ''));
			r.dataset.s = setNorm(label + ' ' + (desc || ''));
			var t = el('div', 't');
			var b = el('b');
			b.textContent = label;
			if (soon) {
				b.appendChild(el('span', 'myc-soon', 'Čoskoro'));
			}
			t.appendChild(b);
			if (desc) {
				var sm = el('small');
				sm.textContent = desc;
				t.appendChild(sm);
			}
			r.appendChild(t);
			if (ctl) {
				var w = el('div', 'c');
				w.appendChild(ctl);
				r.appendChild(w);
			}
			c.appendChild(r);
			if (q && r.dataset.s.indexOf(q) >= 0) {
				r.classList.add('hit');
			}
			return r;
		};
		var toggle = function (key, onChange, disabled) {
			var l = el('label', 'myc-tg');
			var i = el('input');
			i.type = 'checkbox';
			i.checked = key ? !!+P[key] : false;
			i.disabled = !!disabled;
			i.addEventListener('change', function () {
				if (key) {
					P[key] = i.checked ? 1 : 0;
				}
				if (onChange) {
					onChange(i);
				}
				touch();
			});
			l.appendChild(i);
			l.appendChild(el('span'));
			return l;
		};
		var soon = function (c, label, desc, kind) {
			var ctl;
			if (kind === 'sel') {
				ctl = el('span', 'myc-ssel', '—');
			} else if (kind === 'btn') {
				ctl = el('button', 'myc-btn myc-btn2', 'Otvoriť');
				ctl.disabled = true;
			} else {
				ctl = toggle(null, null, true);
			}
			return srow(c, label, desc, ctl, true);
		};
		var chips = function (opts, val, onPick) {
			var w = el('div', 'myc-chips');
			opts.forEach(function (o) {
				var b = el('button', 'myc-chip' + (o[0] === val ? ' on' : ''));
				b.type = 'button';
				if (o[2]) {
					b.style.cssText = o[2];
				}
				b.textContent = o[1];
				b.addEventListener('click', function () {
					w.querySelectorAll('.myc-chip').forEach(function (x) {
						x.classList.remove('on');
					});
					b.classList.add('on');
					onPick(o[0]);
					touch();
				});
				w.appendChild(b);
			});
			return w;
		};
		var defaults = function (keys, local) {
			var b = el('button', 'myc-btn myc-btn2 myc-sdef', 'Obnoviť predvolené');
			b.type = 'button';
			b.addEventListener('click', function () {
				keys.forEach(function (k) {
					P[k] = Array.isArray(DEF[k]) ? DEF[k].slice() : DEF[k];
				});
				if (local) {
					local(); // voľby len pre tento prehliadač (zariadenia, hlasitosť, klávesy)
				}
				applySize(P);
				show(cur);
				touch();
				toast('Predvolené hodnoty sú nastavené a uložené.');
			});
			page.appendChild(b);
		};
		var info = function (c, label, desc, icon) {
			var r = srow(c, label, desc, icon ? el('span', 'myc-sico', icon) : null);
			r.classList.add('info');
			return r;
		};
		// náhľad správy: ako ma vidia ostatní
		var preview = function (c, text) {
			var prev = el('div', 'myc-prev');
			var av = P.av === 'upload' ? P.avurl : P.av === 'account' ? d.accAv : '';
			var nm = P.nick || d.account || d.name;
			var m = { id: 0, t: Math.floor(Date.now() / 1000), text: text || 'Ahoj, takto ma vidia ostatní v chate 😊', mine: false, noView: true, user: { id: -1, name: nm, av: av, c: P.color, f: P.font === 'system' ? '' : P.font, st: P.status === 'invisible' ? '' : P.status } };
			var n = msgNode(m, null);
			n.querySelectorAll('.act').forEach(function (a) {
				a.remove();
			});
			prev.appendChild(n);
			if (P.stext) {
				var st = el('div', 'myc-prev-st');
				st.textContent = '„' + P.stext + '“';
				prev.appendChild(st);
			}
			c.appendChild(prev);
			return prev;
		};
		var livePrev = null;
		var profPrev = null;
		var extraPrev = null; // ďalšia ukážka na stránke (Zobrazenie správ)
		var drawPC = function () {
			if (!profPrev || !profPrev.parentNode) {
				return;
			}
			var B = d.banners || {};
			var TL = d.tagList || {};
			var nw = profileCard({ me: true, name: P.nick || d.account || d.name, av: P.av === 'upload' ? P.avurl : P.av === 'account' ? d.accAv : '', c: P.color, f: P.font === 'system' ? '' : P.font, st: P.status === 'invisible' ? 'off' : P.status, sx: P.stext, bio: P.bio, city: P.city, tags: (P.tags || []).map(function (k) {
				return TL[k];
			}).filter(Boolean), banner: B[P.banner] ? B[P.banner][1] : '', since: d.since, badges: d.badges, act: +P.show_act ? d.act : null });
			nw.classList.add('prev');
			profPrev.parentNode.replaceChild(nw, profPrev);
			profPrev = nw;
		};
		var redrawPrev = function () {
			drawPC();
			if (extraPrev) {
				extraPrev();
			}
			if (livePrev && livePrev.parentNode) {
				var c = livePrev.parentNode;
				var nw = preview(el('div'), livePrev.dataset.t);
				nw.dataset.t = livePrev.dataset.t || '';
				c.replaceChild(nw, livePrev);
				livePrev = nw;
			}
		};
		var SND = [['site', 'Podľa webu'], ['ding', 'Cink'], ['pop', 'Bublina'], ['chime', 'Zvonkohra'], ['bell', 'Zvonček'], ['blip', 'Pípnutie'], ['drop', 'Kvapka'], ['knock', 'Klopanie'], ['none', 'Bez zvuku']];
		// --- stránky
		var PAGES = [
			{ id: 'sprievodca', g: 'Používateľ', i: '🧭', t: 'Sprievodca', d: 'Nastav si chat krok za krokom: meno, vzhľad, záujmy, upozornenia, súkromie.', kw: 'sprievodca uvod zaciatok nastavenie krok za krokom novy pouzivatel zaujmy oblubene miestnosti', b: function () {
				var c0 = card('🧭 Sprievodca chatom', 'Za pár minút si nastavíš meno a fotku, vzhľad, obľúbené miestnosti, upozornenia a súkromie. Každý krok môžeš preskočiť.');
				var gb = el('button', 'myc-btn', '🧭 Spustiť sprievodcu');
				gb.type = 'button';
				gb.addEventListener('click', function () {
					closeSettings();
					setTimeout(function () {
						Onb.open();
					}, 150);
				});
				c0.appendChild(gb);
			} },
			{ id: 'profil', g: 'Používateľ', i: '👤', t: 'Môj profil', d: 'Meno, fotka, stav, o mne a adresa profilu.', kw: 'meno prezyvka fotka avatar stav online prec nerusit neviditelny text stavu vratit o mne bio popis mesto kraj zaujmy pas banner adresa odkaz url profil nahlad', b: function () {
				var c0 = card('Takto ťa vidia ostatní', 'Hore tvoj profil (klik na tvoje meno v chate), dole tvoja správa.');
				profPrev = el('div');
				var prw = el('div', 'myc-prow');
				prw.appendChild(profPrev);
				if (C.logout) {
					// odhlásenie z webu (aj z chatu); po odhlásení sa vráti sem ako hosť
					var lo = el('div', 'myc-logout');
					var loA = el('a', 'myc-btn myc-btn2', '🚪 Odhlásiť sa');
					loA.href = C.logout;
					lo.appendChild(loA);
					var loT = el('small', 'myc-hint');
					loT.textContent = 'Prihlásený ako ' + S.me.name + '. Odhlási ťa z celého webu Hedlajner.';
					lo.appendChild(loT);
					prw.appendChild(lo);
				}
				c0.appendChild(prw);
				drawPC();
				if (d.url) {
					var pl = el('div', 'myc-plink');
					var pa = el('a', '', d.url.replace(/^https?:\/\//, ''));
					pa.href = d.url;
					pa.target = '_blank';
					pa.rel = 'noopener';
					pl.appendChild(el('span', '', '🔗 Odkaz na môj profil: '));
					pl.appendChild(pa);
					var pcB = el('button', 'myc-btn myc-btn2', 'Skopírovať');
					pcB.type = 'button';
					pcB.addEventListener('click', function () {
						copyText(d.url);
					});
					pl.appendChild(pcB);
					c0.appendChild(pl);
					if (d.canHandle) {
						var hw = el('div', 'myc-handle');
						hw.appendChild(el('span', '', d.url.replace(/^https?:\/\//, '').replace(/[^/]+$/, '')));
						var hi = el('input', 'myc-in');
						hi.type = 'text';
						hi.maxLength = 24;
						hi.value = d.handle || '';
						hi.placeholder = 'napr. robertson';
						hi.addEventListener('input', function () {
							var v = hi.value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]/g, '');
							if (v !== hi.value) {
								hi.value = v;
							}
						});
						var hb = el('button', 'myc-btn', 'Uložiť adresu');
						hb.type = 'button';
						hb.addEventListener('click', function () {
							hb.disabled = true;
							api('handle', { method: 'POST', body: { handle: hi.value } }).then(function (r) {
								d.url = r.url;
								d.handle = r.handle;
								pa.textContent = r.url.replace(/^https?:\/\//, '');
								pa.href = r.url;
								toast('Adresa profilu je zmenená. Starý odkaz už nefunguje.');
							}, function (e) {
								toast(e.message);
							}).then(function () {
								hb.disabled = false;
							});
						});
						hw.appendChild(hi);
						hw.appendChild(hb);
						srow(c0, 'Vlastná adresa profilu', '3 až 24 znakov: malé písmená, číslice, pomlčka. Pre používateľov od úrovne 4.', hw).classList.add('wide');
					}
				}
				livePrev = preview(c0);
				var c1 = card('Meno a fotka');
				var nick = el('input', 'myc-in');
				nick.type = 'text';
				nick.maxLength = 24;
				nick.value = P.nick;
				nick.placeholder = d.account || d.name;
				nick.addEventListener('input', function () {
					P.nick = nick.value.trim();
					redrawPrev();
					touch();
				});
				if (d.nickLock) {
					nick.disabled = true; // 1.0.12: raz za 60 dní
				}
				srow(c1, 'Meno v chate', d.nickLock ? 'Meno si môžeš zmeniť len raz za 60 dní – ďalšia zmena od ' + d.nickLock + '.' : 'Prázdne = meno z účtu (' + (d.account || d.name) + '). 2 až 24 znakov. Meno sa dá zmeniť len raz za 60 dní (po zmene máš 15 minút na úpravu).', nick).classList.add('wide');
				var avW = el('div');
				var upW = el('div', 'myc-up');
				avW.appendChild(chips([['initials', 'Iniciály'], ['account', 'Fotka z účtu'], ['upload', 'Vlastná fotka']], P.av, function (v) {
					P.av = v;
					upW.style.display = v === 'upload' ? '' : 'none';
					redrawPrev();
				}));
				var file = el('input');
				file.type = 'file';
				file.accept = 'image/jpeg,image/png,image/webp,image/gif';
				var upB = el('button', 'myc-btn myc-btn2', P.avurl ? 'Zmeniť fotku' : 'Nahrať fotku');
				upB.type = 'button';
				var delB = el('button', 'myc-btn myc-btn2', 'Odstrániť');
				delB.type = 'button';
				delB.style.display = P.avurl ? '' : 'none';
				upB.addEventListener('click', function () {
					file.click();
				});
				file.addEventListener('change', function () {
					if (!file.files[0]) {
						return;
					}
					var fd = new FormData();
					fd.append('file', file.files[0]);
					upB.disabled = true;
					upB.textContent = 'Nahrávam…';
					api('avatar', { method: 'POST', body: fd }).then(function (r) {
						P.av = 'upload';
						P.avurl = r.prefs.avurl;
						d.prefs.avurl = r.prefs.avurl;
						afterPrefs(r);
						toast('Fotka je uložená.');
						upB.textContent = 'Zmeniť fotku';
						delB.style.display = '';
						redrawPrev();
					}, function (e) {
						toast(e.message);
						upB.textContent = P.avurl ? 'Zmeniť fotku' : 'Nahrať fotku';
					}).then(function () {
						upB.disabled = false;
						file.value = '';
					});
				});
				delB.addEventListener('click', function () {
					api('avatar', { method: 'DELETE' }).then(function (r) {
						P.avurl = '';
						P.av = r.prefs.av;
						d.prefs.avurl = '';
						afterPrefs(r);
						show('profil');
						toast('Fotka je odstránená.');
					}, function (e) {
						toast(e.message);
					});
				});
				upW.appendChild(upB);
				upW.appendChild(delB);
				upW.appendChild(el('small', '', 'JPG, PNG, WebP alebo GIF do 5 MB, oreže sa na štvorec.'));
				upW.style.display = P.av === 'upload' ? '' : 'none';
				avW.appendChild(upW);
				srow(c1, 'Fotka', 'Iniciály, fotka z účtu na webe alebo vlastná fotka len pre chat.', avW).classList.add('wide');
				var c2 = card('Stav');
				srow(c2, 'Môj stav', 'Nerušiť: bez zvuku a upozornení. Neviditeľný: nie si v zozname online, písať môžeš normálne.', chips(Object.keys(d.statuses).map(function (k) {
					return [k, d.statuses[k]];
				}), P.status, function (v) {
					P.status = v;
					redrawPrev();
				})).classList.add('wide');
				var stx = el('input', 'myc-in');
				stx.type = 'text';
				stx.maxLength = 60;
				stx.value = P.stext;
				stx.placeholder = 'napr. Hrám snooker, Som v práci…';
				stx.addEventListener('input', function () {
					P.stext = stx.value;
					redrawPrev();
					touch();
				});
				srow(c2, 'Text stavu', 'Krátka veta pod tvojím menom, napríklad čo práve robíš.', stx).classList.add('wide');
				var stIn = function (min) {
					if (min === 'morning') {
						var d7 = new Date();
						d7.setHours(7, 0, 0, 0);
						if (d7 <= new Date()) {
							d7.setDate(d7.getDate() + 1);
						}
						return Math.floor(d7.getTime() / 1000);
					}
					return min ? Math.floor(Date.now() / 1000) + min * 60 : 0;
				};
				var stCur = +P.st_until > Date.now() / 1000 ? 'set' : 0;
				var stR = srow(c2, 'Stav sa vráti sám', stCur ? 'Vráti sa na Online o ' + hhmm(+P.st_until) + '.' : 'Po zvolenom čase sa stav sám prepne späť na Online.', chips([[0, 'Nevracať'], [30, '30 min'], [60, '1 hodina'], [240, '4 hodiny'], ['morning', 'Do rána (7:00)']], stCur ? 'set' : 0, function (v) {
					P.st_until = stIn(v);
					stR.querySelector('small').textContent = P.st_until ? 'Vráti sa na Online o ' + hhmm(P.st_until) + '.' : 'Po zvolenom čase sa stav sám prepne späť na Online.';
				}));
				stR.classList.add('wide');
				var c3 = card('O mne', 'Vidia to ostatní v tvojom profile.');
				var bio = el('textarea', 'myc-in');
				bio.rows = 3;
				bio.maxLength = 190;
				bio.value = P.bio || '';
				bio.placeholder = 'Pár slov o sebe: čo ťa baví, odkiaľ si, prečo si tu…';
				var bioN = el('small', 'myc-cnt', (190 - bio.value.length) + '');
				bio.addEventListener('input', function () {
					P.bio = bio.value;
					bioN.textContent = 190 - bio.value.length;
					redrawPrev();
					touch();
				});
				var bw = el('div', 'myc-biow');
				bw.appendChild(bio);
				bw.appendChild(bioN);
				srow(c3, 'Popis', 'Najviac 190 znakov.', bw).classList.add('wide');
				var city = el('input', 'myc-in');
				city.type = 'text';
				city.maxLength = 40;
				city.value = P.city || '';
				city.placeholder = 'napr. Liptov, Bratislava…';
				city.addEventListener('input', function () {
					P.city = city.value;
					redrawPrev();
					touch();
				});
				srow(c3, 'Mesto alebo kraj', 'Nepovinné. Napíš len to, čo chceš ukázať.', city).classList.add('wide');
				var tw = el('div', 'myc-chips');
				P.tags = (P.tags || []).slice();
				Object.keys(d.tagList || {}).forEach(function (k) {
					var tb = el('button', 'myc-chip' + (P.tags.indexOf(k) >= 0 ? ' on' : ''), d.tagList[k]);
					tb.type = 'button';
					tb.addEventListener('click', function () {
						var i = P.tags.indexOf(k);
						if (i >= 0) {
							P.tags.splice(i, 1);
						} else if (P.tags.length >= 6) {
							toast('Najviac 6 záujmov.');
							return;
						} else {
							P.tags.push(k);
						}
						tb.classList.toggle('on', i < 0);
						redrawPrev();
						touch();
					});
					tw.appendChild(tb);
				});
				srow(c3, 'Záujmy', 'Vyber najviac 6.', tw).classList.add('wide');
				var bnw = el('div', 'myc-chips myc-bnch');
				Object.keys(d.banners || {}).forEach(function (k) {
					var bb = el('button', 'myc-chip myc-bnc' + ((P.banner || '') === k ? ' on' : ''), d.banners[k][0]);
					bb.type = 'button';
					if (d.banners[k][1]) {
						bb.style.background = d.banners[k][1];
					}
					bb.addEventListener('click', function () {
						bnw.querySelectorAll('.myc-chip').forEach(function (x) {
							x.classList.remove('on');
						});
						bb.classList.add('on');
						P.banner = k;
						redrawPrev();
						touch();
					});
					bnw.appendChild(bb);
				});
				srow(c3, 'Pás navrchu profilu', 'Farebný pás za tvojou fotkou.', bnw).classList.add('wide');
				defaults(['nick', 'av', 'status', 'stext', 'bio', 'city', 'tags', 'banner', 'st_until']);
			} },
			{ id: 'sukromie', g: 'Používateľ', i: '🛡️', t: 'Súkromie a bezpečnosť', d: 'Kto ti môže písať, kto vidí tvoj profil a ako ťa chat chráni.', kw: 'sukromne spravy pisat ziadosti spam filter skryt obrazky rozmazat profil viditelnost kto vidi priatelia pridat naposledy aktivita spolocni sifrovanie miznuce hostia', b: function () {
				var c1 = card('Súkromné správy');
				srow(c1, 'Kto mi môže písať súkromne', 'Všetci (aj hostia), len prihlásení alebo nikto.', chips([['all', 'Všetci'], ['users', 'Len prihlásení'], ['none', 'Nikto']], P.pm, function (v) {
					P.pm = v;
				})).classList.add('wide');
				srow(c1, 'Žiadosti o správu od neznámych', 'Prvá správa od človeka, ktorý nie je tvoj priateľ a ešte ste si nepísali, príde ako žiadosť bez zvuku a upozornení. Prijmeš ju, odmietneš alebo zablokuješ.', toggle('req'));
				var cP = card('Môj profil a priatelia');
				srow(cP, 'Kto vidí môj profil', 'Ostatní uvidia len meno a fotku. Správca webu vidí profil vždy.', chips([['all', '🌐 Všetci'], ['users', '👤 Prihlásení'], ['friends', '🤝 Len priatelia']], P.prof_vis || 'all', function (v) {
					P.prof_vis = v;
				})).classList.add('wide');
				srow(cP, 'Kto si ma môže pridať medzi priateľov', 'Priatelia priateľov = má s tebou spoločného priateľa alebo kanál.', chips([['all', 'Všetci'], ['fof', 'Priatelia priateľov'], ['none', 'Nikto']], P.friend_req || 'all', function (v) {
					P.friend_req = v;
				})).classList.add('wide');
				srow(cP, 'Ukazovať, kedy som bol naposledy v chate', 'Pri stave Neviditeľný sa neukazuje nikdy.', toggle('show_seen'));
				srow(cP, 'Ukazovať spoločných priateľov', 'V záložke Spoločné v tvojom profile.', toggle('show_common'));
				srow(cP, 'Ukazovať moju aktivitu', 'Záložka Aktivita v profile: počet správ, dni v chate, čas v hovoroch, kde najčastejšie píšeš a obľúbená reakcia.', toggle('show_act'));
				var c2 = card('Ochrana');
				srow(c2, 'Filter spamu v súkromných správach', 'Možný spam (odkaz od neznámeho, rovnaká správa viacerým ľuďom, veľa @spomenutí) pôjde do skupiny Spam bez zvuku a upozornení. Správy od správcu webu prídu vždy.', chips([['strangers', 'Len od neznámych'], ['all', 'Od všetkých'], ['off', 'Vypnutý']], P.spam || 'strangers', function (v) {
					P.spam = v;
				})).classList.add('wide');
				srow(c2, 'Skryť obrázky', 'Obrázky a videá v správach sa ukážu rozmazané, kým na ne neklikneš. Nič sa nemaže ani necenzuruje.', chips([['off', 'Ukazovať'], ['strangers', 'Od neznámych'], ['all', 'Všetky']], P.img_hide || 'off', function (v) {
					P.img_hide = v;
				})).classList.add('wide');
				var c3 = card('Čo máme navyše oproti Discordu');
				info(c3, 'Miznúce správy', 'Pri písaní nastavíš ⏳ časovač a tvoja správa sa po čase sama zmaže zo servera.', '⏳');
				info(c3, 'Šifrované rozhovory', 'V šifrovanom súkromnom rozhovore 🔐 správy prečíta len prehliadač príjemcu, ani server ich nevidí.', '🔐');
				info(c3, 'Hostia bez účtu', 'Hostia čítajú hlavné miestnosti a môžu písať s prezývkou, s denným limitom.', '👋');
				defaults(['pm', 'req', 'spam', 'prof_vis', 'friend_req', 'show_seen', 'show_common', 'show_act', 'img_hide']);
			} },
			{ id: 'blok', g: 'Používateľ', i: '🚫', t: 'Zablokovaní', d: 'Zablokovaní a ignorovaní ľudia.', kw: 'blokovat zablokovany odblokovat ignorovat ignorovany skryt spravy', b: function () {
				var c1 = card('Zablokovaní ľudia', 'Zablokuješ v profile človeka (klik na jeho meno v chate) tlačidlom Blokovať.');
				var lw = el('div', 'myc-blist');
				lw.appendChild(el('div', 'myc-empty', 'Načítavam…'));
				c1.appendChild(lw);
				api('blocks').then(function (r) {
					lw.innerHTML = '';
					if (!r.blocks.length) {
						lw.appendChild(el('div', 'myc-empty', 'Nikoho nemáš zablokovaného.'));
					}
					r.blocks.forEach(function (u) {
						var ub = el('button', 'myc-btn myc-btn2', 'Odblokovať');
						ub.type = 'button';
						var row = srow(lw, u.name, '', ub);
						row.querySelector('.t').insertBefore(avatarEl({ name: u.name, av: u.av }, 'myc-av'), row.querySelector('.t').firstChild);
						row.classList.add('myc-bu');
						ub.addEventListener('click', function () {
							ub.disabled = true;
							api('block', { method: 'POST', body: { user: u.id, on: 0 } }).then(function (x) {
								if (x.blocks && S.me) {
									S.me.blocks = x.blocks;
								}
								toast(u.name + ' je odblokovaný.');
								show('blok');
							}, function (er) {
								ub.disabled = false;
								toast(er.message);
							});
						});
					});
				}, function (er) {
					lw.innerHTML = '';
					lw.appendChild(el('div', 'myc-empty', er.message));
				});
				var c2 = card('Čo blokovanie robí');
				info(c2, 'Súkromné správy', 'Zablokovaný ti nenapíše a ty jemu tiež nie, kým ho neodblokuješ.', '✉️');
				info(c2, 'Kanály a miestnosti', 'Jeho správy sa ti skryjú. Ak chceš, jednu si klikom ukážeš.', '🙈');
				info(c2, 'Priatelia a pozvánky', 'Nepozve ťa do kanála a nepríde ti od neho e-mail, že si ťa pridal medzi priateľov.', '🚪');
				var c3 = card('Ignorovaní ľudia', 'Miernejšie ako blokovanie: ich správy v miestnostiach a kanáloch sa ti skryjú, súkromne ti písať môžu, ale bez zvuku, notifikácie a e-mailu. Ignorovať začneš v profile človeka → ⋯ → Ignorovať.');
				var iw = el('div', 'myc-blist');
				iw.appendChild(el('div', 'myc-empty', 'Načítavam…'));
				c3.appendChild(iw);
				api('blocks').then(function (r) {
					iw.innerHTML = '';
					if (!(r.ignores || []).length) {
						iw.appendChild(el('div', 'myc-empty', 'Nikoho neignoruješ.'));
					}
					(r.ignores || []).forEach(function (u) {
						var ub = el('button', 'myc-btn myc-btn2', 'Prestať ignorovať');
						ub.type = 'button';
						var row = srow(iw, u.name, '', ub);
						row.querySelector('.t').insertBefore(avatarEl({ name: u.name, av: u.av }, 'myc-av'), row.querySelector('.t').firstChild);
						row.classList.add('myc-bu');
						ub.addEventListener('click', function () {
							ub.disabled = true;
							api('ignore', { method: 'POST', body: { user: u.id, on: 0 } }).then(function (x) {
								if (S.me) {
									S.me.ignores = x.ignores;
								}
								toast(u.name + ' už nie je ignorovaný.');
								show('blok');
							}, function (er) {
								ub.disabled = false;
								toast(er.message);
							});
						});
					});
				});
			} },
			{ id: 'kluce', g: 'Používateľ', i: '🔑', t: 'Prístupové kľúče', d: 'Prihlásenie bez hesla – odtlačkom prsta, tvárou alebo PIN-om zariadenia.', kw: 'pristupovy kluc passkey prihlasenie bez hesla odtlacok tvar pin windows hello iphone android', b: function () {
				var c1 = card('Prístupové kľúče', 'Prihlásiš sa na Hedlajner aj do chatu odtlačkom prsta, tvárou alebo PIN-om svojho telefónu či počítača – bez hesla. Kľúč zostane v zariadení alebo v správcovi hesiel, na web sa ukladá len jeho verejná časť. Doterajšie prihlásenie ti zostane.');
				if (!C.pk) {
					info(c1, 'Prístupové kľúče sú vypnuté', 'Správca ich momentálne nepovolil.', 'ℹ️');
					return;
				}
				var can = !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create);
				var kl = el('div', 'myc-blist');
				kl.appendChild(el('div', 'myc-empty', 'Načítavam…'));
				c1.appendChild(kl);
				var ab = el('button', 'myc-btn', '🔑 Pridať prístupový kľúč');
				ab.type = 'button';
				ab.disabled = !can;
				srow(c1, 'Nový kľúč', can ? 'Prehliadač sa spýta, kam ho uložiť: Windows Hello, iCloud Kľúčenka, Správca hesiel Google, telefón cez QR kód alebo správca hesiel.' : 'Tento prehliadač prístupové kľúče nepodporuje.', ab);
				var pk = function (p, body) { return api(C.pk + p, { method: 'POST', body: body || {} }); };
				var u2b = function (s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var bin = atob(s), b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b.buffer; };
				var b2u = function (buf) { var s = '', b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
				var draw = function (list) {
					kl.innerHTML = '';
					if (!list.length) {
						kl.appendChild(el('div', 'myc-empty', 'Zatiaľ nemáš žiadny prístupový kľúč.'));
					}
					list.forEach(function (k) {
						var db = el('button', 'myc-btn myc-btn2', 'Odstrániť');
						db.type = 'button';
						var row = srow(kl, '🔑 ' + k.name, 'Pridaný ' + k.added + (k.used ? ' · naposledy ' + k.used : '') + (k.synced ? ' · synchronizovaný' : ''), db);
						row.classList.add('myc-bu');
						db.addEventListener('click', function () {
							if (db.dataset.sure !== '1') {
								db.dataset.sure = '1';
								db.textContent = 'Naozaj odstrániť?';
								return;
							}
							db.disabled = true;
							pk('delete', { id: k.id }).then(function (r) {
								draw(r.list);
								toast('Kľúč je odstránený. Odstráň ho aj zo zariadenia alebo zo správcu hesiel.');
							}, function (e) {
								db.disabled = false;
								toast(e.message);
							});
						});
					});
				};
				pk('list').then(function (r) { draw(r.list); }, function (e) { kl.innerHTML = ''; kl.appendChild(el('div', 'myc-empty', e.message)); });
				ab.addEventListener('click', function () {
					ab.disabled = true;
					pk('add-options').then(function (d) {
						var p = d.options.publicKey;
						p.challenge = u2b(p.challenge);
						p.user.id = u2b(p.user.id);
						(p.excludeCredentials || []).forEach(function (x) { x.id = u2b(x.id); });
						return navigator.credentials.create(d.options).then(function (cred) {
							return pk('add', { tok: d.tok, clientDataJSON: b2u(cred.response.clientDataJSON), attestationObject: b2u(cred.response.attestationObject) });
						});
					}).then(function (r) {
						draw(r.list);
						toast('Prístupový kľúč je pridaný. Odteraz sa ním môžeš prihlasovať.');
					}, function (e) {
						if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return;
						toast(e && e.name === 'InvalidStateError' ? 'Tento kľúč už v zariadení máš.' : (e && e.message) || 'Kľúč sa nepodarilo pridať.');
					}).then(function () { ab.disabled = false; });
				});
			} },
			{ id: 'sifrovanie', g: 'Používateľ', i: '🔐', t: 'Šifrovanie a zariadenia', d: 'Prehliadače s mojím šifrovacím kľúčom a záloha kľúča heslom.', kw: 'sifrovanie e2e kluc zariadenia prehliadace zaloha heslo obnovit novy telefon odobrat', b: function () {
				var c0 = card('Ako to funguje', 'Šifrované rozhovory 🔐 šifruje priamo prehliadač. Každý prehliadač má vlastný kľúč a prečíta len správy, ktoré prišli po jeho vytvorení. Záloha heslom umožní prečítať šifrované správy aj na novom zariadení.');
				if (!E2E.ok) {
					info(c0, 'Tento prehliadač nevie šifrovať', 'Potrebuje HTTPS a moderný prehliadač.', '⚠️');
					return;
				}
				var c1 = card('Moje zariadenia', 'Prehliadače, ktoré majú tvoj kľúč. Starý (napr. predaný mobil) odober – nové správy sa preň už nebudú šifrovať.');
				var dl = el('div', 'myc-blist');
				dl.appendChild(el('div', 'myc-empty', 'Načítavam…'));
				c1.appendChild(dl);
				var c2 = card('Záloha kľúča heslom');
				var c2b = el('div');
				c2.appendChild(c2b);
				var c3 = card('Obnoviť na tomto zariadení', 'Nový mobil alebo počítač: zadaj heslo zálohy a prečítaš aj staršie šifrované správy.');
				var draw = function () {
					Promise.all([api('e2e/devices'), E2E.myKid(), E2E.backupKey()]).then(function (r) {
						var d2 = r[0], cur = r[1], localBk = r[2];
						dl.innerHTML = '';
						if (!d2.devices.length) {
							dl.appendChild(el('div', 'myc-empty', 'Žiadne zariadenie zatiaľ nemá kľúč.'));
						}
						d2.devices.slice().reverse().forEach(function (k) {
							var isCur = k.kid === cur;
							var ub = el('button', 'myc-btn myc-btn2', isCur ? 'Toto zariadenie' : 'Odobrať');
							ub.type = 'button';
							ub.disabled = isCur;
							var row = srow(dl, (k.label || 'Prehliadač').replace(/ · .*$/, '') + (isCur ? ' · toto zariadenie' : ''), 'Kľúč od ' + (k.t ? new Date(k.t * 1000).toLocaleDateString('sk-SK') : '?') + ' · ' + (k.label.split(' · ')[1] || ''), ub);
							row.classList.add('myc-bu');
							ub.addEventListener('click', function () {
								if (ub.dataset.sure !== '1') {
									ub.dataset.sure = '1';
									ub.textContent = 'Naozaj odobrať?';
									return;
								}
								ub.disabled = true;
								api('e2e/key/delete', { method: 'POST', body: { kid: k.kid } }).then(function () {
									toast('Zariadenie je odobraté. Ak sa naň znova prihlásiš, vytvorí si nový kľúč.');
									draw();
								}, function (e) {
									ub.disabled = false;
									toast(e.message);
								});
							});
						});
						// záloha
						c2b.innerHTML = '';
						var pw = function (ph) {
							var i = el('input', 'myc-in');
							i.type = 'password';
							i.placeholder = ph;
							i.autocomplete = 'new-password';
							return i;
						};
						var fill = function (pub, btn, txt) {
							btn.disabled = true;
							E2E.backupFill(pub, function (n) {
								btn.textContent = 'Pridávam staršie správy… ' + n;
							}).then(function (n) {
								btn.disabled = false;
								btn.textContent = txt;
								toast(n ? 'Do zálohy pribudlo ' + n + ' starších správ.' : 'Všetky správy, ktoré tento prehliadač číta, už sú v zálohe.');
							}, function (e) {
								btn.disabled = false;
								btn.textContent = txt;
								toast(e.message);
							});
						};
						var createForm = function (label) {
							var w = el('div', 'myc-bkf');
							var p1 = pw('Heslo zálohy (aspoň 10 znakov)');
							var p2 = pw('Heslo ešte raz');
							var cb = el('button', 'myc-btn', label);
							cb.type = 'button';
							cb.addEventListener('click', function () {
								if (p1.value.length < 10) {
									toast('Heslo musí mať aspoň 10 znakov.');
									return;
								}
								if (p1.value !== p2.value) {
									toast('Heslá sa nezhodujú.');
									return;
								}
								cb.disabled = true;
								cb.textContent = 'Šifrujem…';
								E2E.backupCreate(p1.value).then(function (bk) {
									p1.value = p2.value = '';
									toast('Záloha je vytvorená. Teraz do nej pridávam staršie správy.');
									fill(bk.pub, cb, label);
									setTimeout(draw, 500);
								}, function (e) {
									cb.disabled = false;
									cb.textContent = label;
									toast(e.message);
								});
							});
							w.appendChild(p1);
							w.appendChild(p2);
							w.appendChild(cb);
							w.appendChild(el('small', 'myc-hint', 'Heslo si zapamätaj alebo ulož do správcu hesiel – nikto ho nevie obnoviť, ani správca webu. Nepoužívaj heslo od účtu.'));
							return w;
						};
						if (!d2.backup) {
							c2b.appendChild(el('p', 'myc-hint', 'Zatiaľ nemáš zálohu. Vytvor ju tu, v prehliadači, ktorý tvoje šifrované správy číta.'));
							c2b.appendChild(createForm('🔑 Vytvoriť zálohu'));
						} else {
							info(c2b, 'Záloha je zapnutá', 'Vytvorená ' + new Date(d2.backup.t * 1000).toLocaleDateString('sk-SK') + '. Nové šifrované správy sa do nej pridávajú samy.', '✅');
							var fb = el('button', 'myc-btn myc-btn2', 'Doplniť staršie správy do zálohy');
							fb.type = 'button';
							fb.addEventListener('click', function () {
								api('e2e/backup').then(function (b) {
									fill(b.pub, fb, 'Doplniť staršie správy do zálohy');
								}, function (e) {
									toast(e.message);
								});
							});
							srow(c2b, 'Staršie správy', 'Pridá do zálohy správy, ktoré tento prehliadač vie prečítať.', fb);
							var nb = el('details', 'myc-bknew');
							nb.appendChild(el('summary', '', 'Nová záloha s novým heslom'));
							nb.appendChild(el('small', 'myc-hint', 'Stará záloha sa nahradí. Staršie správy sa do novej doplnia z tohto prehliadača.'));
							nb.appendChild(createForm('🔑 Vytvoriť novú zálohu'));
							c2b.appendChild(nb);
							var xb = el('button', 'myc-btn myc-btn2', 'Zrušiť zálohu');
							xb.type = 'button';
							xb.addEventListener('click', function () {
								if (xb.dataset.sure !== '1') {
									xb.dataset.sure = '1';
									xb.textContent = 'Naozaj zrušiť? Na novom zariadení staré správy neprečítaš';
									return;
								}
								api('e2e/backup', { method: 'DELETE' }).then(function () {
									toast('Záloha je zrušená.');
									draw();
								}, function (e) {
									toast(e.message);
								});
							});
							srow(c2b, 'Zrušiť zálohu', 'Šifra zálohy sa zo servera zmaže.', xb);
						}
						// obnova
						c3.querySelectorAll('.myc-bkr, .myc-srow').forEach(function (x) {
							x.remove();
						});
						if (localBk) {
							info(c3, 'Záloha je na tomto zariadení obnovená', 'Tento prehliadač číta aj správy uložené v zálohe.', '✅');
						} else if (d2.backup) {
							var rw = el('div', 'myc-bkr');
							var rp = pw('Heslo zálohy');
							rp.autocomplete = 'current-password';
							var rb = el('button', 'myc-btn', '🔓 Obnoviť');
							rb.type = 'button';
							rb.addEventListener('click', function () {
								rb.disabled = true;
								rb.textContent = 'Overujem heslo…';
								E2E.backupRestore(rp.value).then(function () {
									rp.value = '';
									toast('Hotovo – tento prehliadač teraz číta aj staršie šifrované správy.');
									draw();
								}, function (e) {
									rb.disabled = false;
									rb.textContent = '🔓 Obnoviť';
									toast(e.message);
								});
							});
							rw.appendChild(rp);
							rw.appendChild(rb);
							c3.appendChild(rw);
						} else {
							info(c3, 'Zálohu zatiaľ nemáš', 'Najprv ju vytvor vyššie (v prehliadači, ktorý správy číta).', 'ℹ️');
						}
					}, function (e) {
						dl.innerHTML = '';
						dl.appendChild(el('div', 'myc-empty', e.message));
					});
				};
				draw();
			} },
			{ id: 'udaje', g: 'Používateľ', i: '📦', t: 'Moje údaje', d: 'Stiahni si svoje údaje z chatu alebo zmaž všetky svoje správy.', kw: 'moje udaje export stiahnut json zalohu zmazat spravy vymazat gdpr osobne udaje', b: function () {
				var c1 = card('Stiahnuť moje údaje', 'Jeden súbor (JSON) so všetkým, čo o tebe chat má: tvoje správy (s miestnosťou a časom), nastavenia, profil, priatelia, zablokovaní, ignorovaní, poznámky a kanály.');
				var db = el('button', 'myc-btn', '⬇ Stiahnuť moje údaje');
				db.type = 'button';
				db.addEventListener('click', function () {
					db.disabled = true;
					db.textContent = 'Pripravujem…';
					api('mydata').then(function (d2) {
						var blob = new Blob([JSON.stringify(d2, null, 2)], { type: 'application/json' });
						var a = document.createElement('a');
						a.href = URL.createObjectURL(blob);
						a.download = 'chat-hedlajner-moje-udaje-' + new Date().toISOString().slice(0, 10) + '.json';
						document.body.appendChild(a);
						a.click();
						setTimeout(function () {
							URL.revokeObjectURL(a.href);
							a.remove();
						}, 2000);
						toast('Súbor s tvojimi údajmi sa stiahol (' + d2.spravy.length + ' správ).');
					}, function (e) {
						toast(e.message);
					}).then(function () {
						db.disabled = false;
						db.textContent = '⬇ Stiahnuť moje údaje';
					});
				});
				srow(c1, 'Súbor s mojimi údajmi', 'Šifrované správy 🔐 sú v súbore bez textu (server ich nevie prečítať). Najviac raz za 5 minút.', db);
				var c2 = card('Zmazať všetky moje správy', 'Zmažú sa všetky správy, ktoré si kedy napísal – v miestnostiach, kanáloch aj súkromných rozhovoroch – aj s prílohami. Ostatní namiesto nich uvidia „Správa bola vymazaná“. Nedá sa to vrátiť.');
				var cnt = el('small', 'myc-hint', 'Zisťujem počet správ…');
				c2.appendChild(cnt);
				api('mydata/stats').then(function (st) {
					cnt.textContent = 'Teraz máš v chate ' + st.messages + ' správ.';
				}, function () {
					cnt.textContent = '';
				});
				var cf = el('input', 'myc-in');
				cf.type = 'text';
				cf.placeholder = 'Na potvrdenie napíš ZMAZAŤ';
				cf.autocomplete = 'off';
				var xb = el('button', 'myc-btn myc-danger', '🗑 Zmazať všetky moje správy');
				xb.type = 'button';
				xb.disabled = true;
				cf.addEventListener('input', function () {
					xb.disabled = cf.value.trim().toUpperCase() !== 'ZMAZAŤ';
				});
				var run = function (total) {
					api('mydata/delete', { method: 'POST', body: { confirm: 'ZMAZAŤ' } }).then(function (r) {
						total += r.deleted;
						xb.textContent = 'Mažem… ' + total;
						if (r.left > 0 && r.deleted > 0) {
							run(total);
							return;
						}
						cf.value = '';
						xb.textContent = '🗑 Zmazať všetky moje správy';
						cnt.textContent = 'Hotovo: zmazaných ' + total + ' správ.';
						toast('Zmazaných ' + total + ' tvojich správ.');
					}, function (e) {
						xb.disabled = false;
						xb.textContent = '🗑 Zmazať všetky moje správy';
						toast(e.message);
					});
				};
				xb.addEventListener('click', function () {
					if (xb.dataset.sure !== '1') {
						xb.dataset.sure = '1';
						xb.textContent = 'Naozaj? Klikni znova – nedá sa to vrátiť';
						setTimeout(function () {
							if (xb.dataset.sure === '1' && !xb.disabled) {
								xb.dataset.sure = '';
								xb.textContent = '🗑 Zmazať všetky moje správy';
							}
						}, 6000);
						return;
					}
					xb.dataset.sure = '';
					xb.disabled = true;
					cf.disabled = true;
					run(0);
				});
				var cw = el('div', 'myc-delw');
				cw.appendChild(cf);
				cw.appendChild(xb);
				srow(c2, 'Potvrdenie', 'Napíš ZMAZAŤ a klikni dvakrát.', cw).classList.add('wide');
				var c3 = card('Ďalšie');
				info(c3, 'Zrušenie účtu', 'Celý účet na webe zrušíš v Môj účet na hedlajner.sk (Zrušiť účet). Správy v chate si pred tým môžeš stiahnuť alebo zmazať tu.', '👤');
				info(c3, 'Jednotlivá správa', 'Svoju správu zmažeš kedykoľvek pri správe; časovačom ⏳ sa môže zmazať sama.', '🗑');
				if (C.privacy) {
					var pvA = el('a', 'myc-btn myc-btn2', 'Otvoriť');
					pvA.href = C.privacy;
					pvA.target = '_blank';
					pvA.rel = 'noopener';
					srow(c3, 'Ochrana osobných údajov', 'Ako spracúvame tvoje údaje v chate a na webe.', pvA);
				}
			} },
			{ id: 'vzhlad', g: 'Chat', i: '🎨', t: 'Vzhľad', d: 'Téma, pozadie, hustota a medzery, písmo a farba tvojich správ.', kw: 'zobrazenie sprav vlastne predvolene pismo farba ostatnych pozadie obrazok dna vlastny obrazok gradient farba tapeta tema tmava svetla cierna oled podla zariadenia hustota kompaktne vzdusne medzera pismo font farba velkost textu nahlady odkazov', b: function () {
				var c0 = card('Ukážka');
				livePrev = preview(c0, 'Takto vyzerajú moje správy 👍');
				var c1 = card('Moje správy', 'Písmo a farbu tvojich správ vidia všetci.');
				srow(c1, 'Písmo', '', chips(Object.keys(d.fonts).map(function (k) {
					return [k, d.fonts[k][0], 'font-family:' + d.fonts[k][1]];
				}), P.font, function (v) {
					P.font = v;
					redrawPrev();
				})).classList.add('wide');
				var sw = el('div', 'myc-sw');
				d.colors.forEach(function (cl) {
					var b = el('button', 'myc-swc' + (cl === P.color ? ' on' : ''));
					b.type = 'button';
					b.title = cl ? cl : 'Predvolená';
					b.style.background = cl || 'linear-gradient(135deg,#ededed 50%,#555 50%)';
					b.addEventListener('click', function () {
						sw.querySelectorAll('.myc-swc').forEach(function (x) {
							x.classList.remove('on');
						});
						b.classList.add('on');
						P.color = cl;
						redrawPrev();
						touch();
					});
					sw.appendChild(b);
				});
				srow(c1, 'Farba textu', '', sw).classList.add('wide');
				// Zobrazenie správ (0.73.0): len pre mňa, platí aj pre moje správy
				var cv = card('Zobrazenie správ', 'Len pre teba. Ostatní tvoje správy vidia s písmom a farbou z karty Moje správy.');
				var mvBox = el('div', 'myc-prev');
				cv.appendChild(mvBox);
				var mvNow = Math.floor(Date.now() / 1000);
				var mvDraw = function (force) {
					if (!force && !mvBox.isConnected) {
						return;
					}
					mvBox.innerHTML = '';
					var a = { id: 0, t: mvNow - 60, text: 'Ahoj, ako sa máš? 🙂', mine: false, user: { id: -2, name: 'Janka', av: '', c: '#f783ac', f: 'serif', st: '' } };
					var b = { id: 0, t: mvNow, text: 'Super, ďakujem. Takto vidím správy ja.', mine: true, user: { id: -1, name: P.nick || d.account || d.name, av: P.av === 'upload' ? P.avurl : P.av === 'account' ? d.accAv : '', c: P.color, f: P.font === 'system' ? '' : P.font, st: '' } };
					[a, b].forEach(function (m) {
						var n = msgNode(m, null);
						n.querySelectorAll('.act').forEach(function (z) {
							z.remove();
						});
						mvBox.appendChild(n);
					});
				};
				var mvOwnRows = [];
				var mvShow = function () {
					mvOwnRows.forEach(function (r) {
						r.style.display = P.mview === 'own' ? '' : 'none';
					});
				};
				srow(cv, 'Ako zobrazovať správy', 'Predvolené = každý so svojím písmom a farbou. Vlastné = všetky správy vždy tak, ako si nastavíš nižšie.', chips([['def', 'Predvolené'], ['own', 'Vlastné']], P.mview || 'def', function (v) {
					P.mview = v;
					mvShow();
					mvDraw();
				})).classList.add('wide');
				var mvF = srow(cv, 'Písmo správ', '', chips(Object.keys(d.fonts).map(function (k) {
					return [k, d.fonts[k][0], 'font-family:' + d.fonts[k][1]];
				}), P.mfont || 'system', function (v) {
					P.mfont = v;
					mvDraw();
				}));
				mvF.classList.add('wide');
				var msw = el('div', 'myc-sw');
				d.colors.forEach(function (cl) {
					var b = el('button', 'myc-swc' + (cl === (P.mcolor || '') ? ' on' : ''));
					b.type = 'button';
					b.title = cl ? cl : 'Podľa témy';
					b.style.background = cl || 'linear-gradient(135deg,#ededed 50%,#555 50%)';
					b.addEventListener('click', function () {
						msw.querySelectorAll('.myc-swc').forEach(function (z) {
							z.classList.remove('on');
						});
						b.classList.add('on');
						P.mcolor = cl;
						mvDraw();
						touch();
					});
					msw.appendChild(b);
				});
				var mvC = srow(cv, 'Farba textu správ', 'Prvá voľba = podľa témy (najlepšie čitateľné).', msw);
				mvC.classList.add('wide');
				mvOwnRows.push(mvF, mvC);
				mvShow();
				mvDraw(true);
				extraPrev = mvDraw;
				var c2 = card('Len pre mňa');
				srow(c2, 'Veľkosť písma', 'Mení sa hneď, ostatní to nevidia.', chips([['s', 'Malé'], ['m', 'Stredné'], ['l', 'Veľké']], P.size, function (v) {
					P.size = v;
					applySize(P);
				}));
				srow(c2, 'Téma', 'Podľa zariadenia = svetlá cez deň, ak ju máš v systéme.', chips([['dark', '🌙 Tmavá'], ['black', '⚫ Čierna (OLED)'], ['light', '☀️ Svetlá'], ['auto', '🖥 Podľa zariadenia']], P.theme || 'dark', function (v) {
					P.theme = v;
					applySize(P);
				})).classList.add('wide');
				srow(c2, 'Hustota správ', 'Kompaktné = bez avatarov a s menšími bublinami.', chips([['cozy', 'Vzdušné'], ['normal', 'Predvolené'], ['compact', 'Kompaktné']], P.density || 'normal', function (v) {
					P.density = v;
					applySize(P);
				})).classList.add('wide');
				var gw = el('div', 'myc-vslide');
				var gr = el('input');
				gr.type = 'range';
				gr.min = 0;
				gr.max = 24;
				gr.step = 1;
				gr.value = P.gap === undefined ? 6 : P.gap;
				var go = el('output', '', gr.value + ' px');
				gr.addEventListener('input', function () {
					go.textContent = gr.value + ' px';
					P.gap = +gr.value;
					applySize(P);
					touch();
				});
				gw.appendChild(gr);
				gw.appendChild(go);
				srow(c2, 'Medzera medzi správami', '', gw).classList.add('wide');
				srow(c2, 'Náhľady odkazov', 'Pri odkaze ukázať nadpis, popis a obrázok stránky.', toggle('link_pv', function () {
					applySize(P);
				}));
				if (APP) {
					// Pozadie (0.72.0): obrázok dňa, vlastný obrázok alebo gradient z jednej farby
					var cb = card('Pozadie', 'Len pre teba, na všetkých tvojich zariadeniach.');
					var bgw = el('div', 'myc-bgopts');
					var thumbs = {};
					var bgPick = function (m) {
						if (m === 'own' && !P.bgurl) {
							bgFile.click();
							return;
						}
						P.bg = m;
						bgDraw();
						applySize(P);
						touch();
					};
					[['day', 'Obrázok dňa'], ['own', 'Vlastný obrázok'], ['grad', 'Farebný gradient']].forEach(function (o) {
						var b = el('button', 'myc-bgopt');
						b.type = 'button';
						b.dataset.m = o[0];
						var th = el('span', 'myc-bgth');
						var lb = el('span', 'myc-bglb');
						lb.textContent = o[1];
						b.appendChild(th);
						b.appendChild(lb);
						b.addEventListener('click', function () {
							bgPick(o[0]);
						});
						thumbs[o[0]] = th;
						bgw.appendChild(b);
					});
					srow(cb, 'Pozadie chatu', '', bgw).classList.add('wide');
					// vlastný obrázok: nahrať alebo odstrániť
					var bgFile = el('input');
					bgFile.type = 'file';
					bgFile.accept = 'image/jpeg,image/png,image/webp';
					bgFile.hidden = true;
					var ownW = el('div', 'myc-up');
					var bgUp = el('button', 'myc-btn myc-btn2');
					bgUp.type = 'button';
					var bgDel = el('button', 'myc-btn myc-btn2', 'Odstrániť');
					bgDel.type = 'button';
					bgUp.addEventListener('click', function () {
						bgFile.click();
					});
					bgFile.addEventListener('change', function () {
						if (!bgFile.files[0]) {
							return;
						}
						var fd = new FormData();
						fd.append('file', bgFile.files[0]);
						bgUp.disabled = true;
						bgUp.textContent = 'Nahrávam…';
						api('bg', { method: 'POST', body: fd }).then(function (r) {
							P.bg = 'own';
							P.bgurl = r.prefs.bgurl;
							d.prefs.bgurl = r.prefs.bgurl;
							d.prefs.bg = 'own';
							afterPrefs(r);
							toast('Pozadie je uložené.');
						}, function (e) {
							toast(e.message);
						}).then(function () {
							bgUp.disabled = false;
							bgFile.value = '';
							bgDraw();
							applySize(P);
						});
					});
					bgDel.addEventListener('click', function () {
						api('bg', { method: 'DELETE' }).then(function (r) {
							P.bgurl = '';
							P.bg = r.prefs.bg;
							d.prefs.bgurl = '';
							d.prefs.bg = r.prefs.bg;
							afterPrefs(r);
							bgDraw();
							applySize(P);
							toast('Vlastné pozadie je odstránené.');
						}, function (e) {
							toast(e.message);
						});
					});
					ownW.appendChild(bgFile);
					ownW.appendChild(bgUp);
					ownW.appendChild(bgDel);
					ownW.appendChild(el('small', '', 'JPG, PNG alebo WebP do 10 MB. Veľký obrázok sa zmenší, aby sa chat načítal rýchlo.'));
					var ownRow = srow(cb, 'Vlastný obrázok', '', ownW);
					ownRow.classList.add('wide');
					// gradient: 8 pripravených farieb a vlastná farba
					var gW = el('div', 'myc-sw');
					var BGC = ['#3b6fd8', '#7c4dff', '#d6336c', '#e8590c', '#f2b705', '#2f9e44', '#0c8599', '#495057'];
					var gIn = el('input', 'myc-bgcol');
					gIn.type = 'color';
					gIn.title = 'Vlastná farba';
					gIn.setAttribute('aria-label', 'Vlastná farba');
					var setCol = function (c) {
						P.bgcol = c;
						P.bg = 'grad';
						bgDraw();
						applySize(P);
						touch();
					};
					BGC.forEach(function (c) {
						var b = el('button', 'myc-swc');
						b.type = 'button';
						b.title = c;
						b.dataset.c = c;
						b.style.background = bgGrad(c);
						b.addEventListener('click', function () {
							setCol(c);
						});
						gW.appendChild(b);
					});
					gIn.addEventListener('input', function () {
						setCol(gIn.value.toLowerCase());
					});
					gW.appendChild(gIn);
					var gradRow = srow(cb, 'Farba gradientu', 'Prechod sa spraví sám: svetlejší odtieň s bielou, tvoja farba a tmavší odtieň s čiernou.', gW);
					gradRow.classList.add('wide');
					var bgDraw = function () {
						var m = P.bg === 'own' && P.bgurl ? 'own' : P.bg === 'grad' ? 'grad' : 'day';
						bgw.querySelectorAll('.myc-bgopt').forEach(function (b) {
							b.classList.toggle('on', b.dataset.m === m);
						});
						thumbs.day.style.backgroundImage = S.dayBg || '';
						thumbs.own.style.backgroundImage = P.bgurl ? 'url("' + String(P.bgurl).replace(/"/g, '%22') + '")' : '';
						thumbs.own.textContent = P.bgurl ? '' : '＋';
						thumbs.grad.style.backgroundImage = bgGrad(P.bgcol);
						bgUp.textContent = P.bgurl ? 'Zmeniť obrázok' : 'Nahrať obrázok';
						bgDel.style.display = P.bgurl ? '' : 'none';
						ownRow.style.display = m === 'own' ? '' : 'none';
						gradRow.style.display = m === 'grad' ? '' : 'none';
						var cc = (P.bgcol || '#3b6fd8').toLowerCase();
						gIn.value = cc;
						gW.querySelectorAll('.myc-swc').forEach(function (b) {
							b.classList.toggle('on', b.dataset.c === cc);
						});
					};
					bgDraw();
				}
				defaults(['font', 'color', 'mview', 'mfont', 'mcolor', 'size', 'theme', 'density', 'gap', 'link_pv'].concat(APP ? ['bg', 'bgcol'] : []));
			} },
			{ id: 'pristupnost', g: 'Chat', i: '♿', t: 'Prístupnosť', d: 'Menej pohybu, vyšší kontrast, väčšie tlačidlá a ďalšie úpravy pre pohodlnejšie čítanie.', kw: 'pristupnost animacie pohyb kontrast velke tlacidla podciarknute odkazy meno citacka obrazovky zrak', b: function () {
				var c1 = card('Zobrazenie', 'Len pre teba, mení sa hneď.');
				srow(c1, 'Animácie a pohyb', 'Podľa zariadenia = ako máš nastavené v systéme (Windows, Android, iPhone: obmedziť pohyb).', chips([['auto', 'Podľa zariadenia'], ['reduce', 'Obmedziť'], ['full', 'Zapnuté']], P.a11y_motion || 'auto', function (v) {
					P.a11y_motion = v;
					applySize(P);
				})).classList.add('wide');
				srow(c1, 'Vyšší kontrast', 'Výraznejšie okraje, jasnejší sivý text a žltý rámik okolo prvku, na ktorom je klávesnica.', toggle('a11y_hc', function () {
					applySize(P);
				}));
				srow(c1, 'Väčšie tlačidlá', 'Tlačidlá a voľby aspoň 44 px, ľahšie sa trafia prstom aj myšou.', toggle('a11y_big', function () {
					applySize(P);
				}));
				srow(c1, 'Podčiarknuté odkazy', 'Odkazy v správach sú podčiarknuté, nielen farebné.', toggle('a11y_ul', function () {
					applySize(P);
				}));
				srow(c1, 'Meno pri každej správe', 'Aj keď ten istý človek píše viac správ za sebou.', toggle('a11y_names', function () {
					applySize(P);
				}));
				var c2 = card('Ďalšie pomôcky');
				info(c2, 'Veľkosť písma', 'Nastavíš vo ⚙ → Vzhľad (Malé, Stredné, Veľké). Celú stránku zväčšíš aj Ctrl a +.', '🔠');
				info(c2, 'Svetlá téma', 'Vo ⚙ → Vzhľad → Téma, ak sa ti lepšie číta tmavý text na svetlom.', '☀️');
				info(c2, 'Čítačka obrazovky', 'Správy sa ohlasujú ako nové, tlačidlá pri správach majú popis (Odpovedať, Preposlať, Pripnúť…).', '🔊');
				info(c2, 'Klávesnica', 'Tab prechádza po tlačidlách, Enter a medzerník ich stlačí. Skratky nastavíš v ⚙ → Klávesové skratky.', '⌨️');
				defaults(['a11y_motion', 'a11y_hc', 'a11y_big', 'a11y_ul', 'a11y_names']);
			} },
			{ id: 'smajliky', g: 'Chat', i: '😊', t: 'Smajlíky', d: 'Výrobňa smajlíkov, veľkosť smajlíkov a rýchle reakcie.', kw: 'smajlik emoji vyroba vlastne reakcia like rychle reakcie velkost smajlikov prevod :) emotikony', b: function () {
				var c1 = card('Výrobňa smajlíkov', 'Poskladaj si smajlíka z častí alebo ho urob z obrázka. Používať ho môžu všetci ako :nazov:.');
				var mk = el('button', 'myc-btn', '✏️ Vyrobiť vlastného smajlíka');
				mk.type = 'button';
				mk.addEventListener('click', function () {
					Emo.maker(function () {
						Emo.refresh().then(function () {
							show('smajliky');
						});
					});
				});
				srow(c1, 'Nový smajlík', 'Limit 50 smajlíkov na človeka.', mk);
				var c2 = card('Moje smajlíky');
				var mine = Emo.list.filter(function (e) {
					return e.mine;
				});
				if (!mine.length) {
					info(c2, 'Zatiaľ žiadne', 'Vyrob si prvého tlačidlom vyššie.');
				}
				var gr = el('div', 'myc-semo');
				mine.forEach(function (e) {
					var t = el('div', 'i');
					var im = el('img');
					im.src = e.u;
					im.alt = ':' + e.c + ':';
					t.appendChild(im);
					t.appendChild(el('small', '', ':' + e.c + ':'));
					var x = el('button', 'x', '×');
					x.type = 'button';
					x.title = 'Zmazať smajlíka';
					x.addEventListener('click', function () {
						if (x.dataset.sure !== '1') {
							x.dataset.sure = '1';
							x.textContent = 'zmazať?';
							return;
						}
						api('emoji/' + e.id, { method: 'DELETE' }).then(function (r) {
							Emo.setList(r.emoji);
							show('smajliky');
						}, function (er) {
							toast(er.message);
						});
					});
					t.appendChild(x);
					gr.appendChild(t);
				});
				if (mine.length) {
					c2.appendChild(gr);
				}
				var c3 = card('Pri písaní a reakciách');
				srow(c3, ':) zmeniť na smajlíka', 'Pri odoslaní sa :) zmení na 🙂, :D na 😃, ;) na 😉, <3 na ❤️ a podobne (len samostatne napísané).', toggle('smile_conv'));
				srow(c3, 'Veľkosť smajlíkov v správach', 'Len pre teba.', chips([['s', 'Malé'], ['m', 'Stredné'], ['l', 'Veľké']], P.emo_size || 'm', function (v) {
					P.emo_size = v;
					applySize(P);
				})).classList.add('wide');
				srow(c3, 'Vzhľad smajlíkov', 'Jednotný = rovnaké smajlíky na Windows, Androide aj iPhone (aj vlajky 🇸🇰 na Windows). Systémový = ako ich kreslí tvoje zariadenie.', chips([['noto', 'Jednotný'], ['system', 'Systémový']], P.emo_font || 'noto', function (v) {
					P.emo_font = v;
					applySize(P);
				})).classList.add('wide');
				srow(c3, 'Odtieň pleti', 'Pre smajlíky rúk a ľudí v ponuke 😊 a v návrhoch :slovo. Zmeníš ho aj priamo v ponuke smajlíkov.', chips([['', '✋'], ['1f3fb', '✋🏻'], ['1f3fc', '✋🏼'], ['1f3fd', '✋🏽'], ['1f3fe', '✋🏾'], ['1f3ff', '✋🏿']], P.emo_tone || '', function (v) {
					P.emo_tone = v;
				})).classList.add('wide');
				var qw = el('div', 'myc-qrx');
				var qa = (P.quick_rx && P.quick_rx.length ? P.quick_rx : QRX_DEF).slice(0, 8);
				while (qa.length < 8) {
					qa.push(QRX_DEF[qa.length]);
				}
				qa.forEach(function (v, i) {
					var b = el('button', 'myc-qslot', v);
					b.type = 'button';
					b.title = 'Klikni a vyber iný smajlík';
					b.addEventListener('click', function () {
						Emo.open(b, function (nv) {
							if (/^:[a-z0-9_]+:$/.test(nv)) {
								toast('Do rýchlych reakcií daj bežný smajlík (vlastné sú v ponuke ▾).');
								return;
							}
							qa[i] = nv;
							P.quick_rx = qa.slice();
							b.textContent = nv;
							touch();
						});
					});
					qw.appendChild(b);
				});
				srow(c3, 'Rýchle reakcie', '8 smajlíkov navrchu ponuky pri tlačidle reakcie (▾). Prvý je aj na rýchlom tlačidle pri každej správe (namiesto 👍). Klikni na smajlík a vyber iný.', qw).classList.add('wide');
				defaults(['smile_conv', 'emo_size', 'emo_font', 'emo_tone', 'quick_rx']);
			} },
			{ id: 'spravy', g: 'Chat', i: '💬', t: 'Správy a písanie', d: 'Enter, predvolený časovač mazania a kontrola pravopisu.', kw: 'pisanie enter ctrl enter novy riadok odoslat casovac mazanie predvoleny pravopis kontrola uprava odpoved prilohy', b: function () {
				var c1 = card('Písanie');
				info(c1, 'Klávesy pri písaní', 'Shift a Enter = nový riadok. Šípka hore v prázdnom poli upraví tvoju poslednú správu. Esc zruší úpravu alebo odpoveď.', '⌨️');
				info(c1, 'Prílohy', 'Obrázok vložíš aj cez Ctrl+V alebo pretiahnutím súboru do okna.', '📎');
				srow(c1, 'Enter odošle správu', 'Vypnuté = Enter urobí nový riadok a správu pošleš tlačidlom Poslať alebo Ctrl+Enter (pohodlnejšie na telefóne).', toggle('enter_send'));
				srow(c1, 'Predvolený časovač mojich správ', 'Moje nové správy sa budú samy mazať po zvolenom čase. V miestnosti ho zmeníš tlačidlom ⏳ pri písaní.', chips([[0, '♾️ Nemazať']].concat(Object.keys(S.ttls).map(function (k) {
					return [+k, '⏳ ' + S.ttls[k]];
				})), +P.ttl_def || 0, function (v) {
					P.ttl_def = v;
				})).classList.add('wide');
				srow(c1, 'Kontrola pravopisu', 'Prehliadač podčiarkne chyby (slovenčinu, ak ju má v prehliadači nainštalovanú).', toggle('spell'));
				defaults(['enter_send', 'ttl_def', 'spell']);
			} },
			{ id: 'upozornenia', g: 'Upozornenia', i: '🔔', t: 'Upozornenia', d: 'Notifikácie, e-maily, tichý režim, reakcie a priatelia online.', kw: 'upozornenie notifikacie push email prehliadac zvoncek tichy rezim noc ticho reakcie priatel online mobil oneskorenie pocitac', b: function () {
				var c1 = card('Na tomto zariadení');
				srow(c1, 'Upozornenie prehliadača', 'Keď je chat v skrytej karte, prehliadač ukáže upozornenie.', toggle('notify', function (i) {
					if (i.checked && window.Notification && Notification.permission !== 'granted') {
						Notification.requestPermission().then(function (p) {
							if (p !== 'granted') {
								i.checked = false;
								P.notify = 0;
								touch();
								toast('Prehliadač upozornenia nepovolil. Povolíš ich v nastaveniach stránky (ikona zámku pri adrese).');
							}
						});
					} else if (i.checked && !window.Notification) {
						i.checked = false;
						P.notify = 0;
						toast('Tento prehliadač upozornenia nepodporuje.');
					}
				}));
				if (S.me && !S.me.guest && C.vapid && PWA.ok()) {
					var nb = el('button', 'myc-btn myc-btn2', '…');
					nb.type = 'button';
					var nr = srow(c1, 'Notifikácie aj pri zatvorenom chate', '', nb);
					var nst = nr.querySelector('small') || el('small');
					if (!nst.parentNode) {
						nr.querySelector('.t').appendChild(nst);
					}
					var draw = function () {
						PWA.sub().then(function (sub) {
							nb.textContent = sub ? '🔕 Vypnúť' : '🔔 Zapnúť';
							nb.dataset.on = sub ? '1' : '';
							nst.textContent = sub ? 'Zapnuté: súkromné správy, odpovede, miestnosti so zvončekom a prichádzajúci hovor.' : (window.Notification && Notification.permission === 'denied' ? 'Prehliadač ich zablokoval: povoľ ich v nastaveniach stránky (zámok vedľa adresy).' : 'Vypnuté. Po zapnutí sa prehliadač spýta na povolenie.');
						});
					};
					nb.addEventListener('click', function () {
						nb.disabled = true;
						(nb.dataset.on ? PWA.off() : PWA.on()).then(function (m) {
							if (m) {
								toast(m);
							}
							nb.disabled = false;
							draw();
						}, function (er) {
							nb.disabled = false;
							toast(er && er.message ? er.message : 'Notifikácie sa nepodarilo nastaviť.');
							draw();
						});
					});
					draw();
					// 1.0.42: notifikácie o nových článkoch na webe (podľa rubrík)
					if (C.artCats && C.artCats.length) {
						var aw = el('div', 'myc-chips');
						var picked = (P.art_cats || []).map(Number);
						var drawCats = function () {
							aw.querySelectorAll('.myc-chip').forEach(function (b) {
								var id = +b.dataset.id;
								b.classList.toggle('on', id ? picked.indexOf(id) >= 0 : !picked.length);
							});
							aw.style.display = P.art ? '' : 'none';
						};
						[{ id: 0, name: 'Všetky rubriky' }].concat(C.artCats).forEach(function (c) {
							var b = el('button', 'myc-chip', c.name);
							b.type = 'button';
							b.dataset.id = c.id;
							b.addEventListener('click', function () {
								if (!c.id) {
									picked = [];
								} else if (picked.indexOf(c.id) >= 0) {
									picked.splice(picked.indexOf(c.id), 1);
								} else {
									picked.push(c.id);
								}
								P.art_cats = picked.slice();
								drawCats();
								touch();
							});
							aw.appendChild(b);
						});
						srow(c1, 'Nové články na webe', 'Notifikácia o každom novom článku (aj pri zatvorenom chate) – zo všetkých rubrík alebo len z vybraných. Funguje, keď máš zapnuté notifikácie v tomto zariadení.', toggle('art', drawCats));
						c1.appendChild(aw);
						drawCats();
					}
				}
				var gb = el('button', 'myc-btn myc-btn2', '🔔 Nastaviť miestnosti');
				gb.type = 'button';
				gb.addEventListener('click', function () {
					show('miestnosti');
				});
				srow(c1, 'Kanály a miestnosti', 'Súkromné správy upozorňujú vždy. Kanál alebo miestnosť len so zapnutým zvončekom 🔔. Všetky naraz nastavíš v Upozornenia z miestností.', gb);
				var c2 = card('E-mailom', 'Na e-mail z tvojho účtu na webe.');
				srow(c2, 'Niekto si ma pridal medzi priateľov', '', toggle('mail_friend'));
				srow(c2, 'Nová súkromná správa, keď nie som online', 'Najviac raz za deň, bez obsahu správy.', toggle('mail_pm'));
				srow(c2, 'Niekto ma spomenul @menom, keď nie som online', 'Najviac raz za deň, bez obsahu správy.', toggle('mail_mention'));
				var c3 = card('Kedy upozorniť');
				srow(c3, 'Reakcie na moje správy', 'Notifikácia, keď niekto dá na tvoju správu smajlíka (najviac raz za 10 minút na správu).', chips([['off', 'Nikdy'], ['dm', 'Len v súkromných'], ['all', 'Všade']], P.rx_notify || 'dm', function (v) {
					P.rx_notify = v;
				})).classList.add('wide');
				srow(c3, 'Priateľ je online', 'Krátke upozornenie, keď príde niekto z tvojich priateľov (keď máš chat otvorený).', toggle('friend_on'));
				var qw = el('div', 'myc-quiet');
				var qt = function (k, def) {
					var i = el('input', 'myc-in');
					i.type = 'time';
					i.value = P[k] || def;
					i.addEventListener('change', function () {
						if (/^\d\d:\d\d$/.test(i.value)) {
							P[k] = i.value;
							touch();
						}
					});
					return i;
				};
				qw.appendChild(el('span', '', 'od'));
				qw.appendChild(qt('quiet_from', '22:00'));
				qw.appendChild(el('span', '', 'do'));
				qw.appendChild(qt('quiet_to', '07:00'));
				srow(c3, 'Tichý režim', 'V tomto čase bez zvukov a notifikácií (aj na mobile). Prichádzajúci hovor zazvoní.', toggle('quiet'));
				c3.appendChild(qw);
				srow(c3, 'Na mobil až keď nie som pri počítači', 'Notifikácia na mobil príde s oneskorením a len vtedy, ak správu medzitým neprečítaš (napr. na počítači).', chips([[0, 'Hneď'], [1, 'Po 1 min'], [5, 'Po 5 min'], [10, 'Po 10 min']], +P.push_delay || 0, function (v) {
					P.push_delay = v;
				})).classList.add('wide');
				defaults(['notify', 'mail_friend', 'mail_pm', 'mail_mention', 'rx_notify', 'friend_on', 'quiet', 'quiet_from', 'quiet_to', 'push_delay', 'art', 'art_cats']);
			} },
			{ id: 'miestnosti', g: 'Upozornenia', i: '🔕', t: 'Upozornenia z miestností', d: 'Zvončeky a stlmenie všetkých miestností, kanálov a rozhovorov na jednom mieste.', kw: 'zvoncek stlmit stlmene miestnosti kanaly rozhovory upozornenia vsetky spravy predvolene hromadne', b: function () {
				// stav miestnosti: all = zvonček (každá správa), def = predvolené, mute = stlmená
				var stOf = function (r) {
					return r.muted ? 'mute' : bellOn(r.id) ? 'all' : 'def';
				};
				var apply = function (rooms, st) {
					var p = myPrefs();
					var bells = (p.bells || []).map(Number);
					var mutes = (p.mutes || []).map(Number);
					rooms.forEach(function (r) {
						var id = +r.id;
						bells = bells.filter(function (x) {
							return x !== id;
						});
						if (st === 'all') {
							bells.push(id);
						}
						if (r.kind === 'room') {
							mutes = mutes.filter(function (x) {
								return x !== id;
							});
							if (st === 'mute') {
								mutes.push(id);
							}
						} else if (!!r.muted !== (st === 'mute')) {
							api('channels/' + id + '/mute', { method: 'POST', body: { on: st === 'mute' } }).catch(function (e) {
								toast(e.message);
							});
						}
						r.muted = st === 'mute';
					});
					p.bells = bells;
					p.mutes = mutes;
					api('prefs', { method: 'POST', body: { bells: bells, mutes: mutes } }).then(function () {
						bar0.classList.add('ok');
						setTimeout(function () {
							bar0.classList.remove('ok');
						}, 1200);
					}, function (e) {
						toast(e.message);
					});
					syncBell();
					renderRooms();
				};
				var c0 = card('', '');
				c0.appendChild(el('p', 'd', '🔔 Všetky správy = zvuk a notifikácia pri každej novej správe. Predvolené = upozorní len súkromná správa a odpoveď na tvoju správu. 🔕 Stlmené = bez zvuku, upozornení a počítadla neprečítaných. Ukladá sa hneď.'));
				var fi = el('input', 'myc-in');
				fi.type = 'search';
				fi.placeholder = '🔍 Hľadať miestnosť, kanál alebo človeka';
				c0.appendChild(fi);
				var bar0 = el('div', 'myc-chips myc-nall');
				[['all', '🔔 Všade všetky správy'], ['def', 'Všade predvolené'], ['mute', '🔕 Stlmiť všetko']].forEach(function (o) {
					var b = el('button', 'myc-chip', o[1]);
					b.type = 'button';
					b.addEventListener('click', function () {
						apply(list(), o[0]);
						draw();
						toast('Nastavené pre ' + list().length + ' miestností.');
					});
					bar0.appendChild(b);
				});
				c0.appendChild(bar0);
				var wrap = el('div', 'myc-nrooms');
				page.appendChild(wrap);
				var list = function () {
					return S.rooms.filter(function (r) {
						return !r.hid && !r.req && !r.spam;
					});
				};
				var norm = function (x) {
					return setNorm(x);
				};
				var draw = function () {
					wrap.innerHTML = '';
					var q2 = norm(fi.value.trim());
					var groups = {};
					list().forEach(function (r) {
						var nm = r.kind === 'dm' && r.other ? r.other.name : r.name;
						if (q2 && norm(nm).indexOf(q2) < 0) {
							return;
						}
						(groups[r.grp] = groups[r.grp] || []).push(r);
					});
					var order = GORDER.concat(Object.keys(groups).filter(function (g) {
						return GORDER.indexOf(g) < 0;
					}));
					var any = false;
					order.forEach(function (g) {
						if (!groups[g]) {
							return;
						}
						any = true;
						var c = el('section', 'myc-scard');
						var h = el('div', 'myc-ngh');
						h.appendChild(el('h3', '', (GRP[g] || g) + ' (' + groups[g].length + ')'));
						var gc = el('div', 'myc-chips');
						[['all', '🔔'], ['def', 'Predvolené'], ['mute', '🔕']].forEach(function (o) {
							var b = el('button', 'myc-chip', o[1]);
							b.type = 'button';
							b.title = o[0] === 'all' ? 'Celá skupina: všetky správy' : o[0] === 'mute' ? 'Celá skupina: stlmiť' : 'Celá skupina: predvolené';
							b.addEventListener('click', function () {
								apply(groups[g], o[0]);
								draw();
							});
							gc.appendChild(b);
						});
						h.appendChild(gc);
						c.appendChild(h);
						groups[g].forEach(function (r) {
							var row = el('div', 'myc-nrow');
							row.appendChild(r.kind === 'dm' && r.other ? avatarEl({ name: r.other.name, av: r.other.av }, 'myc-av') : el('i', 'ic', r.kind === 'channel' ? r.icon || '#' : slugIcon(r)));
							row.appendChild(el('span', 'nm', (r.kind === 'dm' && r.other ? r.other.name : r.name)));
							var cs = el('div', 'myc-chips');
							var cur0 = stOf(r);
							[['all', '🔔 Všetky'], ['def', 'Predvolené'], ['mute', '🔕 Stlmené']].forEach(function (o) {
								var b = el('button', 'myc-chip' + (o[0] === cur0 ? ' on' : ''), o[1]);
								b.type = 'button';
								b.addEventListener('click', function () {
									cs.querySelectorAll('.myc-chip').forEach(function (x) {
										x.classList.remove('on');
									});
									b.classList.add('on');
									apply([r], o[0]);
								});
								cs.appendChild(b);
							});
							row.appendChild(cs);
							c.appendChild(row);
						});
						wrap.appendChild(c);
					});
					if (!any) {
						wrap.appendChild(el('div', 'myc-empty', 'Nič sa nenašlo.'));
					}
				};
				fi.addEventListener('input', draw);
				draw();
			} },
			{ id: 'zvuky', g: 'Upozornenia', i: '🔊', t: 'Zvuky', d: 'Zvuky správ a hovoru a ich hlasitosť.', kw: 'zvuk cink bublina zvoncek hlasitost zvukov ticho mikrofon ton prichod odchod hovor vyskusat', b: function () {
				var c1 = card('Zvuky správ');
				srow(c1, 'Zvuky zapnuté', 'Hlavný vypínač všetkých zvukov správ.', toggle('sound'));
				srow(c1, 'Súkromná správa', 'Klik na zvuk ho prehrá.', chips(SND, P.snd_pm || 'site', function (v) {
					P.snd_pm = v;
					v === 'site' ? playEvent('pm') : playSound(v);
				})).classList.add('wide');
				srow(c1, 'Správa v kanáli alebo miestnosti', 'Len v miestnostiach so zapnutým zvončekom 🔔.', chips(SND, P.snd_room || 'site', function (v) {
					P.snd_room = v;
					v === 'site' ? playEvent('room') : playSound(v);
				})).classList.add('wide');
				var tst = el('button', 'myc-btn myc-btn2', '▶ Skúsiť');
				tst.type = 'button';
				tst.addEventListener('click', function () {
					var o = S.me.prefs;
					S.me.prefs = { sound: 1, status: 'online' };
					dingAt = 0;
					ding();
					S.me.prefs = o;
				});
				srow(c1, 'Vyskúšať zvuk', '', tst);
				var c2 = card('Zvuky hovoru');
				srow(c2, 'Stlmenie a zapnutie mikrofónu', 'Krátky zvuk pri stlmení a zapnutí.', toggle('snd_mute'));
				srow(c2, 'Niekto prišiel alebo odišiel', 'Zvuk pri vstupe a odchode z hovoru.', toggle('snd_join'));
				var sv = el('div', 'myc-vslide');
				var svr = el('input');
				svr.type = 'range';
				svr.min = 0;
				svr.max = 100;
				svr.step = 5;
				svr.value = P.snd_vol === undefined ? 100 : P.snd_vol;
				var svo = el('output', '', svr.value + ' %');
				svr.addEventListener('input', function () {
					svo.textContent = svr.value + ' %';
					P.snd_vol = +svr.value;
					touch();
				});
				svr.addEventListener('change', function () {
					var o = S.me.prefs;
					S.me.prefs = Object.assign({}, o, { sound: 1, status: 'online', snd_vol: +svr.value });
					playSound('ding');
					S.me.prefs = o;
				});
				sv.appendChild(svr);
				sv.appendChild(svo);
				var c4 = card('Hlasitosť');
				srow(c4, 'Hlasitosť zvukov chatu', 'Správy aj zvuky hovoru, od tichých po hlasné. Po pustení posuvníka zaznie ukážka.', sv).classList.add('wide');
				defaults(['sound', 'snd_pm', 'snd_room', 'snd_mute', 'snd_join', 'snd_vol']);
			} },
			{ id: 'hlas', g: 'Hlas a video', i: '🎙️', t: 'Mikrofón a zvuk', d: 'Mikrofón, reproduktor, test, spracovanie hlasu a stlač a hovor.', kw: 'mikrofon reproduktor sluchadla zariadenie test mikrofonu nahravka hovor hlas potlacenie sumu ozvena automaticka hlasitost zosilnenie push to talk stlac a hovor klaves', b: function () {
				var c1 = card('Pri vstupe do hovoru');
				srow(c1, 'Mikrofón zapnutý', 'Po pripojení do hovoru ťa hneď počuť.', toggle('call_mic'));
				srow(c1, 'Počujem ostatných', 'Vypnuté = vstúpiš do hovoru stlmený.', toggle('call_snd'));
				var c2 = card('Zariadenia', 'Výber platí v tomto prehliadači (na mobile a počítači môžeš mať iný).');
				var devSel = function (kind, key, label, desc) {
					var sl = el('select', 'myc-in');
					srow(c2, label, desc, sl).classList.add('wide');
					sl.addEventListener('change', function () {
						Dev.set(key, sl.value);
						toast('Uložené pre tento prehliadač. Platí od ďalšieho pripojenia do hovoru.');
					});
					return { kind: kind, key: key, el: sl };
				};
				var DS = [devSel('audioinput', 'mic', 'Mikrofón', '')];
				if (Dev.sinkOk) {
					DS.push(devSel('audiooutput', 'spk', 'Reproduktor alebo slúchadlá', 'Kam ide zvuk hovoru a vysielačky.'));
				} else {
					info(c2, 'Reproduktor alebo slúchadlá', 'Tento prehliadač nedovoľuje vybrať výstup zvuku, použije sa predvolený v systéme (výber funguje v Chrome a Edge).', '🔈');
				}
				var perm = el('button', 'myc-btn myc-btn2', '🔓 Povoliť a ukázať názvy zariadení');
				perm.type = 'button';
				perm.style.display = 'none';
				srow(c2, 'Názvy zariadení', 'Prehliadač ukáže názvy, až keď povolíš mikrofón.', perm).classList.add('myc-permrow');
				var fill = function () {
					Dev.list().then(function (ds) {
						var noLabel = false;
						DS.forEach(function (x) {
							var cur = Dev.get(x.key);
							x.el.innerHTML = '';
							var o0 = el('option', '', 'Predvolené v systéme');
							o0.value = '';
							x.el.appendChild(o0);
							ds.filter(function (d) {
								return d.kind === x.kind && d.deviceId !== 'default' && d.deviceId !== 'communications';
							}).forEach(function (d, i) {
								if (!d.label) {
									noLabel = true;
								}
								var o = el('option', '', d.label || (x.kind === 'audioinput' ? 'Mikrofón ' : 'Výstup ') + (i + 1));
								o.value = d.deviceId;
								o.selected = d.deviceId === cur;
								x.el.appendChild(o);
							});
						});
						var pr = c2.querySelector('.myc-permrow');
						if (pr) {
							pr.style.display = noLabel ? '' : 'none';
						}
						perm.style.display = noLabel ? '' : 'none';
					});
				};
				perm.addEventListener('click', function () {
					Dev.grab({ audio: true }).then(function () {
						Dev.stopAll();
						fill();
					}, function () {
						toast('Prehliadač nepovolil mikrofón. Povoľ ho v nastaveniach stránky (zámok vedľa adresy).');
					});
				});
				fill();
				// test mikrofónu: pásik hlasitosti a nahrávka na prehratie (bez ozveny do reproduktora)
				var tw = el('div', 'myc-mictest');
				var bar0 = el('div', 'lvl');
				var bar1 = el('i');
				bar0.appendChild(bar1);
				var tb = el('button', 'myc-btn', '🎙 Spustiť test');
				tb.type = 'button';
				var rb = el('button', 'myc-btn myc-btn2', '⏺ Nahrať 5 s a prehrať');
				rb.type = 'button';
				rb.disabled = true;
				var tmsg = el('small', '', 'Povedz pár slov: pásik ukáže, ako silno ťa počuť. Nahrávka sa nikam neposiela.');
				tw.appendChild(bar0);
				var tbar = el('div', 'bar');
				tbar.appendChild(tb);
				tbar.appendChild(rb);
				tw.appendChild(tbar);
				tw.appendChild(tmsg);
				srow(c2, 'Test mikrofónu', 'S nastaveným potlačením šumu a ozveny.', null).classList.add('wide');
				c2.appendChild(tw);
				var tst = null;
				tb.addEventListener('click', function () {
					if (tst) {
						Dev.stopAll();
						tst = null;
						bar1.style.width = '0';
						tb.textContent = '🎙 Spustiť test';
						rb.disabled = true;
						return;
					}
					Dev.grab({ audio: Dev.audio() }).then(function (st) {
						tst = st;
						tb.textContent = '⏹ Zastaviť test';
						rb.disabled = !window.MediaRecorder;
						fill();
						var AC = window.AudioContext || window.webkitAudioContext;
						Dev.ac = new AC();
						var an = Dev.ac.createAnalyser();
						an.fftSize = 512;
						Dev.ac.createMediaStreamSource(st).connect(an);
						var buf = new Float32Array(an.fftSize);
						var loop = function () {
							an.getFloatTimeDomainData(buf);
							var pc = Dev.dbPc(buf);
							Dev.lvl = pc;
							Dev.lvlT = Date.now();
							bar1.style.width = pc + '%';
							bar1.className = pc > 92 ? 'hi' : pc > 30 ? 'ok' : '';
							Dev.raf = requestAnimationFrame(loop);
						};
						loop();
					}, function (er) {
						toast(er && er.name === 'NotAllowedError' ? 'Prehliadač nepovolil mikrofón. Povoľ ho v nastaveniach stránky (zámok vedľa adresy).' : 'Mikrofón sa nespustil: ' + (er && er.message ? er.message : er));
					});
				});
				rb.addEventListener('click', function () {
					if (!tst) {
						return;
					}
					var ch = [];
					var mr = new MediaRecorder(tst);
					mr.ondataavailable = function (e) {
						ch.push(e.data);
					};
					mr.onstop = function () {
						var au = new Audio(URL.createObjectURL(new Blob(ch, { type: mr.mimeType })));
						Dev.sink(au);
						tmsg.textContent = '▶ Prehrávam nahrávku…';
						au.onended = function () {
							tmsg.textContent = 'Hotovo. Ak bolo počuť šum, zapni Potlačenie šumu; ak bolo ticho, vyber iný mikrofón.';
							rb.disabled = false;
						};
						au.play();
					};
					rb.disabled = true;
					tmsg.textContent = '⏺ Nahrávam 5 sekúnd, hovor…';
					mr.start();
					setTimeout(function () {
						if (mr.state === 'recording') {
							mr.stop();
						}
					}, 5000);
				});
				var slider = function (key, label, desc, max) {
					var w = el('div', 'myc-vslide');
					var r = el('input');
					r.type = 'range';
					r.min = 0;
					r.max = max;
					r.step = 5;
					r.value = Dev.vol(key);
					var o = el('output', '', r.value + ' %');
					r.addEventListener('input', function () {
						o.textContent = r.value + ' %';
						store.set(key, r.value);
						if (key === 'volOut') {
							Call.applyOut();
						}
					});
					w.appendChild(r);
					w.appendChild(o);
					srow(c2, label, desc, w).classList.add('wide');
				};
				slider('volIn', 'Hlasitosť mikrofónu', 'Zosilnenie tvojho hlasu (100 % = bez zmeny). Platí od ďalšieho zapnutia mikrofónu.', 200);
				slider('volOut', 'Hlasitosť ostatných', 'Celková hlasitosť hovoru a vysielačky. Jednotlivých ľudí nastavíš v hovore na ich dlaždici.', 100);
				// 0.99.9: hlasové hlásenia v hovore
				var annT = toggle(null, function (i) {
					store.set('annOff', i.checked ? '' : '1');
				});
				annT.querySelector('input').checked = store.get('annOff') !== '1';
				srow(c2, 'Hlásenia v hovoroch', 'Ženský hlas ohlási, kto prišiel a odišiel, zapnutie mikrofónu, zdieľanie, odpojenie a koniec hovoru (nie vo Vysielačke).', annT);
				slider('annVol', 'Hlasitosť hlásení', 'Ako nahlas znejú hlásenia v hovore (predvolene 50 %).', 100);
				// 0.99.0: citlivosť mikrofónu – živý pásik a šúpatko hranice, od ktorej sa mikrofón zapne
				var vw = el('div', 'myc-vad');
				var vm = el('div', 'myc-vadm');
				var vfill = el('i', 'f');
				var vmark = el('b', 'th');
				vm.appendChild(vfill);
				vm.appendChild(vmark);
				var vr = el('input');
				vr.type = 'range';
				vr.min = 0;
				vr.max = 90;
				vr.step = 1;
				vr.value = Dev.vad();
				vr.setAttribute('aria-label', 'Citlivosť mikrofónu');
				var vo = el('output');
				var vst = el('small', 'st');
				var vshow = function () {
					var t = +vr.value;
					vo.textContent = t ? t + ' %' : 'Vypnuté';
					vmark.style.left = t + '%';
					vmark.style.display = t ? '' : 'none';
				};
				vr.addEventListener('input', function () {
					store.set('vadTh', String(vr.value));
					vshow();
				});
				vshow();
				var vrow = el('div', 'myc-vslide');
				vrow.appendChild(vr);
				vrow.appendChild(vo);
				vw.appendChild(vm);
				vw.appendChild(vrow);
				vw.appendChild(vst);
				srow(c2, 'Citlivosť mikrofónu', 'Mikrofón vysiela, len keď je zvuk nad čiarou (aktivácia hlasom). Šúpatkom posuň čiaru tesne nad šum v miestnosti. Vľavo = vypnuté, vysiela stále. Na pásik spusti Test mikrofónu vyššie alebo buď v hovore.', vw).classList.add('wide');
				var vloop = function () {
					if (!vw.isConnected) {
						return;
					}
					if (Call) {
						Call.vadWant = Date.now() + 3000; // v hovore meria mikrofón aj pri vypnutej citlivosti (pre pásik)
					}
					var inCall = Call && Call.vad && Call.vad.mst;
					var lv = inCall ? Call.vad.lvl : Dev.lvlT && Date.now() - Dev.lvlT < 400 ? Dev.lvl : 0; // v hovore skutočný mikrofón hovoru
					var th = +vr.value;
					vfill.style.width = lv + '%';
					var on = !th || lv >= th;
					vfill.className = 'f' + (on && lv > 2 ? ' on' : '');
					vst.textContent = !Dev.lvlT && !inCall ? '' : !th ? '🎙 Vysiela stále' : (inCall ? Call.vad.open : on) ? '🟢 Vysiela' : '⚪ Ticho – nevysiela';
					requestAnimationFrame(vloop);
				};
				requestAnimationFrame(vloop);
				var c3 = card('Spracovanie hlasu', 'Robí ho prehliadač, platí pre hovory aj vysielačku od ďalšieho pripojenia.');
				var aiT = toggle(null, function (i) {
					store.set('aiNs', i.checked ? '1' : '0');
					toast(i.checked ? '🤖 AI potlačenie šumu zapnuté – platí od ďalšieho zapnutia mikrofónu.' : 'AI potlačenie šumu vypnuté – platí od ďalšieho zapnutia mikrofónu.');
				});
				aiT.querySelector('input').checked = store.get('aiNs') !== '0';
				srow(c3, 'AI potlačenie šumu', 'Umelá inteligencia priamo v tvojom prehliadači nechá len hlas: odstráni klávesnicu, myš, ventilátor, psa, deti či hluk z ulice. Nič sa nikam neposiela. Platí v hovoroch od ďalšieho zapnutia mikrofónu.', aiT);
				srow(c3, 'Potlačenie šumu', 'Základné potlačenie v prehliadači (ventilátor, šum). Na klávesnicu je lepšie AI potlačenie vyššie.', toggle('call_ns'));
				srow(c3, 'Potlačenie ozveny', 'Dôležité, keď nemáš slúchadlá.', toggle('call_ec'));
				srow(c3, 'Automatická hlasitosť', 'Zosilní tichý hlas, stíši hlasný.', toggle('call_agc'));
				var c4 = card('Stlač a hovor', 'Mikrofón je zapnutý, len kým držíš kláves alebo tlačidlo 🎙 v hovore.');
				srow(c4, 'Stlač a hovor v hovoroch', 'Vysielačka ho má vždy.', toggle('call_ptt'));
				var kb = el('button', 'myc-btn myc-btn2', '⌨ ' + Dev.keyName(Dev.pttKey()));
				kb.type = 'button';
				kb.addEventListener('click', function () {
					kb.textContent = 'Stlač kláves…';
					Dev.capture = true;
					var h = function (e) {
						e.preventDefault();
						e.stopPropagation();
						document.removeEventListener('keydown', h, true);
						Dev.capture = false;
						if (e.code !== 'Escape') {
							store.set('pttKey', e.code);
						}
						kb.textContent = '⌨ ' + Dev.keyName(Dev.pttKey());
					};
					document.addEventListener('keydown', h, true);
				});
				srow(c4, 'Kláves', 'Funguje, keď je okno chatu aktívne. Medzerník sa ignoruje, keď píšeš správu. Platí v tomto prehliadači.', kb);
				defaults(['call_mic', 'call_snd', 'call_ns', 'call_ec', 'call_agc', 'call_ptt'], function () {
					['dev_mic', 'dev_spk', 'volIn', 'volOut', 'pttKey', 'vadTh', 'annOff', 'annVol', 'aiNs'].forEach(function (k) {
						store.set(k, '');
					});
					Call.applyOut();
				});
			} },
			{ id: 'kamera', g: 'Hlas a video', i: '📷', t: 'Kamera a obrazovka', d: 'Kamera s náhľadom a kvalita zdieľania obrazovky.', kw: 'kamera video nahlad vyber kamery obrazovka zdielanie kvalita fps', b: function () {
				var c1 = card('Zdieľanie obrazovky');
				srow(c1, 'Kvalita', 'Ostré pre text a dokumenty, plynulé pre video a hry.', chips([['text', '📄 Ostré (text)'], ['s30', '🎬 Plynulé 30 FPS'], ['s60', '🎮 Hra 60 FPS'], ['max', '🚀 Max 1440p'], ['eco', '⚡ Úsporné 720p']], P.scr_q || 'text', function (v) {
					P.scr_q = v;
				})).classList.add('wide');
				var c2 = card('Kamera', 'Výber kamery platí v tomto prehliadači.');
				var csl = el('select', 'myc-in');
				srow(c2, 'Kamera', '', csl).classList.add('wide');
				var cw = el('div', 'myc-camtest');
				var cv = el('video');
				cv.autoplay = true;
				cv.muted = true;
				cv.playsInline = true;
				cw.appendChild(cv);
				var cb = el('button', 'myc-btn', '📷 Zapnúť náhľad');
				cb.type = 'button';
				cw.appendChild(cb);
				c2.appendChild(cw);
				var cst = null;
				var cfill = function () {
					Dev.list().then(function (ds) {
						var cur = Dev.get('cam');
						csl.innerHTML = '';
						var o0 = el('option', '', 'Predvolená v systéme');
						o0.value = '';
						csl.appendChild(o0);
						ds.filter(function (d) {
							return d.kind === 'videoinput';
						}).forEach(function (d, i) {
							var o = el('option', '', d.label || 'Kamera ' + (i + 1));
							o.value = d.deviceId;
							o.selected = d.deviceId === cur;
							csl.appendChild(o);
						});
					});
				};
				var cstart = function () {
					Dev.stopAll();
					var id = Dev.get('cam');
					Dev.grab({ video: id ? { deviceId: { exact: id } } : true }).then(function (st) {
						cst = st;
						cv.srcObject = st;
						cw.classList.add('on');
						cb.textContent = '⏹ Vypnúť náhľad';
						cfill();
					}, function (er) {
						toast(er && er.name === 'NotAllowedError' ? 'Prehliadač nepovolil kameru. Povoľ ju v nastaveniach stránky (zámok vedľa adresy).' : 'Kamera sa nezapla: ' + (er && er.message ? er.message : er));
					});
				};
				cb.addEventListener('click', function () {
					if (cst) {
						Dev.stopAll();
						cst = null;
						cw.classList.remove('on');
						cb.textContent = '📷 Zapnúť náhľad';
					} else {
						cstart();
					}
				});
				csl.addEventListener('change', function () {
					Dev.set('cam', csl.value);
					toast('Uložené pre tento prehliadač.');
					if (cst) {
						cstart();
					}
				});
				cfill();
				srow(c2, 'Náhľad pred zapnutím kamery', 'V hovore najprv uvidíš seba a vyberieš kameru, ostatní ťa uvidia až po potvrdení.', toggle('cam_prev'));
				defaults(['scr_q', 'cam_prev'], function () {
					store.set('dev_cam', '');
				});
			} },
			{ id: 'vysielacka', g: 'Hlas a video', i: '📻', t: 'Vysielačka', d: 'Vysielačka v 10 kanáloch, kláves a pípnutie.', kw: 'vysielacka ptt kanal prenos klaves medzernik pipnutie zvuk', b: function () {
				var c1 = card('Vysielačka', 'Stlačíš, hovoríš, pustíš. Šetrí prenos dát, hodí sa aj na mobilné dáta.');
				var ob = el('button', 'myc-btn', '📻 Otvoriť vysielačku');
				ob.type = 'button';
				ob.addEventListener('click', function () {
					closeSettings();
					WT.open();
				});
				srow(c1, 'Vysielačka', '', ob);
				var wk = el('button', 'myc-btn myc-btn2', '⌨ ' + Dev.keyName(store.get('wtKey') || 'Space'));
				wk.type = 'button';
				wk.addEventListener('click', function () {
					wk.textContent = 'Stlač kláves…';
					Dev.capture = true;
					var h = function (e) {
						e.preventDefault();
						e.stopPropagation();
						document.removeEventListener('keydown', h, true);
						Dev.capture = false;
						if (e.code !== 'Escape') {
							store.set('wtKey', e.code);
						}
						wk.textContent = '⌨ ' + Dev.keyName(store.get('wtKey') || 'Space');
					};
					document.addEventListener('keydown', h, true);
				});
				srow(c1, 'Vysielanie klávesom', 'Drž kláves a hovor, keď je vysielačka otvorená. Platí v tomto prehliadači.', wk);
				srow(c1, 'Zvuk pípnutia', 'Pípnutie na začiatku a konci vysielania.', toggle('wt_beep'));
				defaults(['wt_beep'], function () {
					store.set('wtKey', '');
				});
			} },
			{ id: 'aplikacia', g: 'Aplikácia', i: '📲', t: 'Aplikácia', d: 'Rozloženie, aplikácia na ploche a spustenie so systémom.', kw: 'aplikacia instalovat plocha telefon desktop zobrazenie rozlozenie spustit so systemom po zapnuti autostart windows mac', b: function () {
				var c1 = card('Zobrazenie');
				if (APP && setMode) {
					srow(c1, 'Rozloženie', 'Mení sa hneď a pamätá si ho tento prehliadač. Na mobile je predvolený Telefón.', chips([['phone', '📱 Telefón'], ['desktop', '🖥 Desktop']], root.classList.contains('mode-phone') ? 'phone' : 'desktop', function (v) {
						setMode(v);
					})).classList.add('wide');
				} else if (C.appUrl) {
					var fa = el('a', 'myc-btn', '⤢ Otvoriť chat na celú obrazovku');
					fa.href = C.appUrl;
					srow(c1, 'Chat na celú obrazovku', '', fa);
				}
				var cv = card('Verzia');
				info(cv, 'Hedlajner Chat ' + (C.version || ''), 'Aplikácia sa nesťahuje znova – vždy sa načíta zo servera. Keď vyjde nová verzia, hore sa ukáže pásik Obnoviť a chat v pozadí sa obnoví sám.', '🏷️');
				var c2 = card('Aplikácia na ploche');
				var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
				if (standalone) {
					info(c2, 'Chat beží ako aplikácia', 'Aktualizuje sa sama.', '✅');
				} else {
					var ib = el('button', 'myc-btn', '📲 Nainštalovať');
					ib.type = 'button';
					ib.addEventListener('click', function () {
						PWA.install();
					});
					srow(c2, 'Nainštalovať aplikáciu', 'Android, Windows (Chrome, Edge) aj iPhone (Safari → Pridať na plochu).', ib);
				}
				var c3 = card('Spustiť so systémom', 'Aby sa chat otvoril sám po zapnutí počítača. Prehliadač to za aplikáciu zapnúť nevie, nastavíš to raz takto (najprv chat nainštaluj ako aplikáciu):');
				info(c3, 'Windows – Chrome', 'Do adresy napíš chrome://apps, pravým tlačidlom klikni na Chat Hedlajner a zapni Spustiť aplikáciu pri prihlásení.', '🪟');
				info(c3, 'Windows – Edge', 'Do adresy napíš edge://apps, pri Chat Hedlajner klikni na ⋯ → Podrobnosti o aplikácii a zapni Automaticky spustiť pri prihlásení do zariadenia.', '🪟');
				info(c3, 'Mac', 'Chrome: chrome://apps → pravý klik → Spustiť pri prihlásení. Alebo Systémové nastavenia → Všeobecné → Položky pri prihlásení → + a vyber Chat Hedlajner.', '🍎');
				info(c3, 'Mobil (Android, iPhone)', 'Aplikácie sa po zapnutí telefónu samy nespúšťajú. Zapni radšej notifikácie v ⚙ → Upozornenia, prídu aj pri zatvorenom chate.', '📱');
			} },
			{ id: 'data', g: 'Aplikácia', i: '📶', t: 'Úspora dát', d: 'Menej prenesených dát na mobile: obrázky až na klik, bez náhľadov, nižšia kvalita hovoru.', kw: 'uspora dat mobilne data internet obrazky nahlady hovor kvalita wifi', b: function () {
				var c1 = card('Úspora dát', 'Platí len v tomto prehliadači – na mobile si ju zapni zvlášť.');
				var nt = Saver.net();
				var stx = { cell: '📶 Teraz si na mobilných dátach.', wifi: '📡 Teraz si na Wi-Fi alebo kábli.', save: '📉 V prehliadači alebo telefóne je zapnutá úspora dát.', slow: '🐢 Teraz je pomalé pripojenie.', '': 'Typ pripojenia tento prehliadač neprezradí (napr. na počítači) – „Len na mobilných dátach“ sa tu nezapne, zvoľ Vždy, ak ju chceš.' }[nt];
				var stR = srow(c1, 'Úspora dát', stx + (Saver.on() ? ' Úspora je teraz zapnutá.' : ' Úspora je teraz vypnutá.'), chips([['off', 'Vypnutá'], ['mobile', 'Len na mobilných dátach'], ['on', 'Vždy']], Saver.mode(), function (v) {
					store.set('saver', v);
					stR.querySelector('small').textContent = stx + (Saver.on() ? ' Úspora je teraz zapnutá.' : ' Úspora je teraz vypnutá.');
					toast(Saver.on() ? 'Úspora dát je zapnutá (prejaví sa pri ďalších správach).' : 'Úspora dát je vypnutá.');
				}));
				stR.classList.add('wide');
				var c2 = card('Čo úspora robí');
				info(c2, 'Obrázky až na klik', 'Obrázky a GIFy v správach sa nenačítajú samy, ukáže sa tlačidlo „klikni a načítaj“.', '🖼');
				info(c2, 'Bez náhľadov odkazov', 'Pri odkazoch sa nesťahuje karta s obrázkom stránky.', '🔗');
				info(c2, 'Videá až po spustení', 'Video sa začne sťahovať až po stlačení ▶.', '🎬');
				info(c2, 'Hovor v nízkej kvalite', 'Kamera 360p a hlas ako telefón, šetrí dáta aj batériu. Vysielačka šetrí dáta vždy.', '📞');
			} },
			{ id: 'skratky', g: 'Aplikácia', i: '⌨️', t: 'Klávesové skratky', d: 'Vlastné a pevné klávesové skratky.', kw: 'klavesy skratky vlastne zmenit ctrl alt shift enter esc hladat stlmit mikrofon miestnost neprecitane vysielacka', b: function () {
				var c0 = card('Moje skratky', 'Klikni na skratku a stlač nové klávesy (napr. Ctrl + Shift + M). Esc zruší, Backspace skratku vypne. Platia v tomto prehliadači, keď je chat otvorený.');
				var km = Keys.map();
				Object.keys(Keys.def).forEach(function (k) {
					var b = el('button', 'myc-kbtn', Keys.label(km[k]));
					b.type = 'button';
					b.addEventListener('click', function () {
						b.textContent = 'Stlač klávesy…';
						b.classList.add('rec');
						Dev.capture = true;
						var h = function (e) {
							if (/^(Control|Alt|Shift|Meta)/.test(e.key)) {
								return; // čaká sa na hlavný kláves
							}
							e.preventDefault();
							e.stopPropagation();
							document.removeEventListener('keydown', h, true);
							Dev.capture = false;
							b.classList.remove('rec');
							var m2 = Keys.map();
							if (e.code === 'Escape') {
								b.textContent = Keys.label(m2[k]);
								return;
							}
							var c = e.code === 'Backspace' || e.code === 'Delete' ? '' : Keys.combo(e);
							if (c && !/^(Ctrl|Alt)\+/.test(c) && !/^F\d+$/.test(e.code)) {
								toast('Skratka musí mať Ctrl alebo Alt (alebo byť kláves F1 až F12), aby neprekážala pri písaní.');
								b.textContent = Keys.label(m2[k]);
								return;
							}
							var dup = Object.keys(m2).filter(function (o) {
								return o !== k && c && m2[o] === c;
							})[0];
							if (dup) {
								m2[dup] = '';
								toast('Skratka ' + Keys.label(c) + ' bola pri „' + Keys.names[dup] + '“, tam je teraz vypnutá.');
							}
							m2[k] = c;
							Keys.save(m2);
							show('skratky');
						};
						document.addEventListener('keydown', h, true);
					});
					srow(c0, Keys.names[k], k === 'find' ? 'V aplikácii chat.hedlajner.sk (na webe ostane hľadanie prehliadača).' : k === 'mute' || k === 'deaf' ? 'Keď si v hovore.' : '', b);
				});
				var rb = el('button', 'myc-btn myc-btn2', 'Obnoviť predvolené skratky');
				rb.type = 'button';
				rb.addEventListener('click', function () {
					Keys.save({});
					show('skratky');
					toast('Skratky sú predvolené.');
				});
				c0.appendChild(rb);
				var c1 = card('Pevné skratky');
				var es = myPrefs().enter_send === undefined || +myPrefs().enter_send;
				[[es ? 'Enter' : 'Ctrl + Enter', 'Poslať správu'], [es ? 'Shift + Enter' : 'Enter', 'Nový riadok'], ['↑ v prázdnom poli', 'Upraviť moju poslednú správu'], ['Esc', 'Zrušiť úpravu alebo odpoveď, zavrieť náhľad obrázka alebo ponuku'], ['Ctrl + V', 'Vložiť obrázok zo schránky ako prílohu'], ['@', 'Spomenúť človeka (ponuka mien)'], [Dev.keyName(Dev.pttKey()), 'Stlač a hovor v hovore (ak je zapnuté)'], [Dev.keyName(store.get('wtKey') || 'Space'), 'Vysielať vo vysielačke (držať)']].forEach(function (k) {
					srow(c1, k[1], '', el('kbd', 'myc-kbd', k[0]));
				});
				info(c1, 'Zmeniť kláves stlač a hovor a vysielačky', 'V ⚙ → Mikrofón a zvuk a ⚙ → Vysielačka.', '🎙️');
			} },
			{ id: 'kanaly', g: 'Moje kanály', i: '🏠', t: 'Moje kanály', d: 'Kanály, ktoré si založil alebo moderuješ.', kw: 'kanal zakladatel moderator pravidla automod pozvanky vyhodenie', b: function () {
				var c1 = card('Kanály, ktoré spravujem');
				var my = S.rooms.filter(function (r) {
					return r.kind === 'channel' && (r.role === 'owner' || r.role === 'mod');
				});
				if (!my.length) {
					info(c1, 'Zatiaľ žiadne', 'Nový kanál založíš v zozname kanálov tlačidlom + Nový.');
				}
				my.forEach(function (r) {
					var ob = el('button', 'myc-btn myc-btn2', 'Spravovať');
					ob.type = 'button';
					ob.addEventListener('click', function () {
						S.room = r.id;
						openInfo(r.id);
					});
					srow(c1, r.name, r.role === 'owner' ? 'Zakladateľ' : 'Moderátor', ob);
				});
				var c2 = card('Ochrana kanála');
				info(c2, 'Pravidlá kanála', 'Napíš pravidlá, ktoré člen pred prvou správou odsúhlasí. Nastavíš ich v kanáli: ⓘ info → Pravidlá kanála.', '📜');
				info(c2, 'Žiadosť o vstup', 'Zapni v úprave kanála „Vstup so schválením“: kto sa chce pridať, pošle žiadosť a ty ju prijmeš v ⓘ info → Žiadosti o vstup. Kanály bez tohto nastavenia sú otvorené ako doteraz.', '✋');
				info(c2, 'AutoMod', 'Zastaví záplavu správ, hromadné @spomínanie, zakázané slová a odkazy od nových členov, prípadne člena dočasne umlčí. Nastavíš ho v kanáli: ⓘ info → AutoMod.', '🛡️');
				info(c2, 'Umlčanie a záznam akcií', 'Člena umlčíš na 10 min, 1 h alebo 1 deň v ⓘ info → Členovia. Kto koho vyhodil, umlčal alebo čo zmenil, je v Zázname akcií moderátorov.', '📋');
			} }
		];
		if (S.me && S.me.mod) {
			PAGES.push({ id: 'zakazy', g: 'Moderovanie', i: '🚫', t: 'Zákazy v chate', d: 'Kto má stlmené písanie alebo zákaz, do kedy a prečo.', kw: 'zakaz zakazat ban stlmit mute odblokovat moderator moderovanie hostia spam urazky', b: function () {
				var c1 = card('Aktívne zákazy', 'Zákaz dáš pri správe cez ⋯ → Zakázať v chate alebo v profile človeka → ⋯. Môže správca webu a používatelia od úrovne 4.');
				var lw = el('div', 'myc-blist');
				lw.appendChild(el('div', 'myc-empty', 'Načítavam…'));
				c1.appendChild(lw);
				var c2 = card('Posledné zákazy');
				var lg = el('div', 'myc-banlog');
				c2.appendChild(lg);
				api('ban').then(function (r) {
					lw.innerHTML = '';
					if (!r.bans.length) {
						lw.appendChild(el('div', 'myc-empty', 'Nikto nemá zákaz.'));
					}
					r.bans.forEach(function (u) {
						var ub = el('button', 'myc-btn myc-btn2', 'Upraviť');
						ub.type = 'button';
						var row = srow(lw, u.name, (u.type === 'ban' ? '🚫 Zákaz ' : '🔇 Stlmený ') + banWhen(u.until) + (u.why ? ' · ' + u.why : '') + (u.by ? ' · dal ' + u.by : ''), ub);
						row.querySelector('.t').insertBefore(avatarEl({ name: u.name, av: u.av }, 'myc-av'), row.querySelector('.t').firstChild);
						row.classList.add('myc-bu');
						ub.addEventListener('click', function () {
							openBan(u.id, u.name);
						});
					});
					if (!r.log.length) {
						lg.appendChild(el('div', 'myc-empty', 'Zatiaľ nič.'));
					}
					r.log.forEach(function (l) {
						var t = l.type === 'none' ? '✅ zrušil zákaz: ' : l.type === 'ban' ? '🚫 zakázal: ' : '🔇 stlmil: ';
						var it = el('div', 'it');
						it.appendChild(el('time', '', new Date(l.t * 1000).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })));
						it.appendChild(el('span', '', l.byName + ' ' + t + l.who + (l.type !== 'none' ? ' (' + banWhen(l.until) + ')' : '') + (l.why ? ' – ' + l.why : '') + (l.del ? ' · zmazané správy: ' + l.del : '')));
						lg.appendChild(it);
					});
				}, function (er) {
					lw.innerHTML = '';
					lw.appendChild(el('div', 'myc-empty', er.message));
				});
				var c3 = card('Ako zákazy fungujú');
				info(c3, 'Stlmiť', 'Človek chat číta, ale nepíše, nereaguje a nehovorí v hovore. Uvidí, do kedy a prečo.', '🔇');
				info(c3, 'Zakázať úplne', 'Chat nevidí vôbec a hneď ho odpojí aj z hovoru. Hosťovi sa zablokuje aj nová prezývka z tej istej IP adresy.', '🚫');
				info(c3, 'Kto komu', 'Správcovi webu a redakcii zákaz dať nejde. Iného moderátora môže zakázať len správca a zákaz od správcu zmení len on.', '🛡️');
			} });
		}
		if (S.me && S.me.admin) {
			PAGES.push({ id: 'web', g: 'Správca webu', i: '⚙️', t: 'Chat na celom webe', d: 'Nastavenia chatu pre všetkých (len správca).', kw: 'spravca admin hostia limity zakazane slova', b: function () {
				var c1 = card('Administrácia');
				var a = el('a', 'myc-btn', 'Otvoriť administráciu My Chat ↗');
				a.href = C.adminUrl || '/wp-admin/admin.php?page=my-chat';
				a.target = '_blank';
				a.rel = 'noopener';
				srow(c1, 'My Chat vo WordPresse', 'Hostia, limity správ, zakázané slová, miestnosti, nahlásené správy.', a);
			} });
		}
		// rozšírenia nastavení z iných doplnkov (My Storage → Moje súbory): window.MyChatSettingsExt = [function (ctx) { ctx.pages.push({…}) }]
		(window.MyChatSettingsExt || []).forEach(function (fn) {
			try {
				fn({ pages: PAGES, card: card, srow: srow, info: info, el: el, me: S.me, conf: C, goRoom: typeof goRoom === 'function' ? goRoom : null });
			} catch (e) {}
		});
		var byId = {};
		PAGES.forEach(function (p) {
			byId[p.id] = p;
		});
		// --- záložky (v aplikácii ľavý panel, v bubline riadok nad obsahom)
		var nav = el('nav', 'myc-snav');
		var navList = el('div', 'l');
		var drawNav = function () {
			navList.innerHTML = '';
			var lastG = '';
			var n = 0;
			PAGES.forEach(function (p) {
				if (q && setNorm(p.t + ' ' + p.d + ' ' + p.kw).indexOf(q) < 0) {
					return;
				}
				n++;
				if (p.g !== lastG) {
					lastG = p.g;
					navList.appendChild(el('div', 'g', p.g));
				}
				var b = el('button', 'it' + (p.id === cur ? ' on' : ''));
				b.type = 'button';
				b.appendChild(el('span', 'i', p.i));
				b.appendChild(document.createTextNode(p.t));
				b.addEventListener('click', function () {
					show(p.id);
					if (APP) {
						root.classList.remove('side-open');
					}
				});
				navList.appendChild(b);
			});
			if (!n) {
				navList.appendChild(el('div', 'myc-empty', 'Nič sa nenašlo.'));
			}
		};
		if (APP) {
			var who = el('div', 'me');
			who.appendChild(avatarEl({ name: S.me.name, av: S.me.av, st: P.status === 'invisible' ? '' : P.status }, 'myc-av'));
			var wn = el('span');
			wn.appendChild(el('b', '', ''));
			wn.firstChild.textContent = S.me.name;
			wn.appendChild(el('small', '', d.statuses[P.status] || ''));
			who.appendChild(wn);
			nav.appendChild(who);
		}
		var srch = el('input', 'myc-in myc-ssrch');
		srch.type = 'search';
		srch.placeholder = '🔍 Hľadať v nastaveniach';
		srch.addEventListener('input', function () {
			q = setNorm(srch.value.trim());
			drawNav();
			var first = navList.querySelector('.it');
			if (q && first && !navList.querySelector('.it.on')) {
				first.click();
			} else {
				show(cur);
			}
		});
		nav.appendChild(srch);
		nav.appendChild(navList);
		if (APP && setNav) {
			setNav.innerHTML = '';
			setNav.appendChild(nav);
		} else {
			box.appendChild(nav);
		}
		box.appendChild(page);
		box.appendChild(bar);
		var show = function (id) {
			var p = byId[id] || PAGES[0];
			cur = p.id;
			S.setPage = p.id;
			livePrev = null;
			Dev.stopAll(); // test mikrofónu a náhľad kamery končia pri odchode zo stránky
			page.innerHTML = '';
			var h = el('div', 'myc-sh');
			h.appendChild(el('h2', '', p.i + ' ' + p.t));
			h.appendChild(el('p', '', p.d));
			page.appendChild(h);
			p.b();
			// voľby, ktoré platia len v tomto prehliadači (zariadenia, hlasitosť, klávesy, rozloženie)
			var LOCAL = ['Úspora dát', 'Mikrofón', 'Reproduktor alebo slúchadlá', 'Hlasitosť mikrofónu', 'Hlasitosť ostatných', 'Hlásenia v hovoroch', 'Hlasitosť hlásení', 'Citlivosť mikrofónu', 'AI potlačenie šumu', 'Kláves', 'Kamera', 'Vysielanie klávesom', 'Rozloženie', 'Notifikácie aj pri zatvorenom chate', 'Moje skratky'];
			var nLoc = 0;
			page.querySelectorAll('.myc-srow .t > b, .myc-scard > h3').forEach(function (b) {
				var tx = (b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild.textContent : b.textContent).trim();
				if (LOCAL.indexOf(tx) >= 0 && (b.tagName !== 'H3' || tx === 'Moje skratky')) {
					var lb = el('span', 'myc-loc', '📍 toto zariadenie');
					lb.title = 'Platí len v tomto prehliadači. Na mobile alebo inom počítači si to nastavíš zvlášť.';
					b.appendChild(lb);
					nLoc++;
				}
			});
			if (nLoc) {
				h.appendChild(el('p', 'myc-locnote', '📍 = platí len v tomto prehliadači; ostatné voľby sa ukladajú k účtu a platia všade, kde sa prihlásiš.'));
			}
			navList.querySelectorAll('.it').forEach(function (b, i) {
				b.classList.toggle('on', b.textContent.indexOf(p.t) >= 0);
			});
			headTitle.textContent = APP ? 'Nastavenia · ' + p.t : 'Nastavenia';
			body.scrollTop = 0;
			var hit = page.querySelector('.myc-srow.hit');
			if (hit) {
				hit.scrollIntoView({ block: 'center' });
			}
		};
		drawNav();
		show(cur);
	};
	var keepText = function (sec) {
		sec = +sec || 0;
		return sec >= 86400 ? (sec / 86400 === 1 ? '24 hodinách' : Math.round(sec / 86400) + ' dňoch') : Math.round(sec / 3600) + ' hodine';
	};
	// spoločné okno v paneli (info o kanáli, nový kanál, objaviť, profil): ako nastavenia, späť vráti chat
	var openView = function (title, build) {
		if (title.indexOf('Vysielačka') < 0) {
			WT.close();
		}
		if (!S.open) {
			setOpen(true);
		}
		S.set = true;
		downB.classList.remove('on');
		msgList = null;
		root.classList.remove('myc-setmode');
		if (setNav) {
			setNav.innerHTML = '';
		}
		headTitle.textContent = title;
		backBtn.style.visibility = 'visible'; backBtn.style.display = '';
		foot.style.display = 'none';
		if (APP) {
			root.classList.remove('side-open');
		}
		body.innerHTML = '';
		var box = el('div', 'myc-set');
		box.appendChild(el('div', 'myc-empty', 'Načítavam…'));
		body.appendChild(box);
		body.scrollTop = 0;
		build(box);
		return box;
	};
	// preposlanie: výber miestnosti, kanála alebo rozhovoru, voliteľný komentár
	var openForward = function (m, row) {
		var src = roomById(S.room) || {};
		var raw = m.e2e ? row.dataset.plain || '' : m.text;
		var body0 = splitFwd(raw);
		var text = body0.t;
		if (!text) {
			toast('Túto správu sa nepodarilo preposlať (šifrovaná správa sa ešte neotvorila).');
			return;
		}
		var orig = body0.f ? body0.f : [m.user.name, src.kind === 'dm' ? 'súkromný rozhovor' : src.name || ''];
		var fromRoom = S.room;
		openView('↪ Preposlať správu', function (box) {
			box.innerHTML = '';
			var pv = el('div', 'myc-fwdpv');
			pv.appendChild(fwdHead(orig));
			var pt = el('div', 'x');
			fillText(pt, text.length > 400 ? text.slice(0, 400) + '…' : text);
			pv.appendChild(pt);
			box.appendChild(pv);
			var cm = el('textarea', 'myc-in');
			cm.rows = 2;
			cm.maxLength = 1000;
			cm.placeholder = 'Pridať komentár (nepovinné, pošle sa za preposlanou správou)';
			box.appendChild(cm);
			var fi = el('input', 'myc-in');
			fi.type = 'search';
			fi.placeholder = '🔍 Komu poslať (miestnosť, kanál, človek)';
			box.appendChild(fi);
			var lw = el('div', 'myc-fwdl');
			box.appendChild(lw);
			var canWrite = function (r) {
				if (r.req || r.spam || r.hid || r.blocked || r.id === fromRoom) {
					return false;
				}
				if (r.ro && !(S.me && S.me.admin) && r.role !== 'owner' && r.role !== 'mod') {
					return false;
				}
				return !(r.kind === 'channel' && r.rulesNeed);
			};
			var send = function (r, btn) {
				btn.disabled = true;
				var full = '[[fwd:' + orig[0].replace(/[|\[\]\n]/g, '') + '|' + orig[1].replace(/[|\[\]\n]/g, '') + ']]\n' + text;
				var p = r.e2ee ? E2E.encrypt(r.id, full).then(function (x2) {
					return api('messages', { method: 'POST', body: { room: r.id, text: x2.payload, e2e: 1 } });
				}) : api('messages', { method: 'POST', body: { room: r.id, text: text, fwd: m.id } });
				p.then(function () {
					var c = cm.value.trim();
					if (!c) {
						return null;
					}
					return r.e2ee ? E2E.encrypt(r.id, c).then(function (x3) {
						return api('messages', { method: 'POST', body: { room: r.id, text: x3.payload, e2e: 1 } });
					}) : api('messages', { method: 'POST', body: { room: r.id, text: c } });
				}).then(function () {
					btn.textContent = '✓ Poslané';
					btn.classList.add('ok');
					toast('Preposlané do ' + (r.kind === 'dm' && r.other ? r.other.name : r.name) + '.');
				}, function (e) {
					btn.disabled = false;
					toast(e.message);
				});
			};
			var norm = function (s) {
				return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
			};
			var draw = function () {
				var q = norm(fi.value.trim());
				lw.innerHTML = '';
				var n = 0;
				S.rooms.filter(canWrite).forEach(function (r) {
					var nm = r.kind === 'dm' && r.other ? r.other.name : r.name;
					if (q && norm(nm).indexOf(q) < 0) {
						return;
					}
					n++;
					var it = el('div', 'it');
					it.appendChild(r.kind === 'dm' && r.other ? avatarEl({ name: r.other.name, av: r.other.av }, 'myc-av') : el('i', 'ic', r.kind === 'channel' ? r.icon || '#' : '💬'));
					it.appendChild(el('span', '', (r.e2ee ? '🔐 ' : '') + nm));
					var sb = el('button', 'myc-btn myc-btn2', 'Poslať');
					sb.type = 'button';
					sb.addEventListener('click', function () {
						send(r, sb);
					});
					it.appendChild(sb);
					lw.appendChild(it);
				});
				if (!n) {
					lw.appendChild(el('div', 'myc-empty', 'Nič sa nenašlo.'));
				}
			};
			fi.addEventListener('input', draw);
			draw();
			var bar = el('div', 'myc-setbar');
			vBtn(bar, 'Hotovo', 'myc-btn2', closeSettings);
			box.appendChild(bar);
		});
	};
	// @ ponuka mien pre ďalšie pole (vlákno): host = obal poľa (ponuka sa ukáže nad ním), roomFn = ID miestnosti
	var menAC = function (ta, host, roomFn) {
		var picked = {};
		var box = el('div', 'myc-mention');
		box.style.display = 'none';
		host.appendChild(box);
		var mn = { list: [], i: 0, start: -1, tmr: null, seq: 0 };
		var close = function () {
			box.style.display = 'none';
			mn.list = [];
			mn.start = -1;
		};
		var pick = function (u) {
			var v = ta.value, pos = ta.selectionStart;
			var ins = '@' + u.name + ' ';
			picked[u.name] = u.id;
			ta.value = v.slice(0, mn.start) + ins + v.slice(pos);
			var c = mn.start + ins.length;
			ta.setSelectionRange(c, c);
			close();
			ta.focus();
		};
		var draw = function () {
			box.innerHTML = '';
			box.appendChild(el('div', 'myc-mn-h', 'Spomenúť v správe'));
			if (!mn.list.length) {
				close();
				return;
			}
			mn.list.forEach(function (u, k) {
				var b = el('button', 'myc-mn' + (k === mn.i ? ' on' : ''));
				b.type = 'button';
				b.appendChild(avatarEl({ name: u.name, av: u.av, st: u.on ? u.st || 'online' : '' }, 'myc-av myc-rav' + (u.on ? ' is-on' : '')));
				var tx = el('span', 'myc-mn-t');
				var nm = el('b');
				nm.textContent = u.name;
				tx.appendChild(nm);
				tx.appendChild(el('small', '', u.bot ? '🤖 asistent' : (u.on ? 'online' : 'offline')));
				b.appendChild(tx);
				b.addEventListener('mousedown', function (ev) {
					ev.preventDefault();
					pick(u);
				});
				box.appendChild(b);
			});
			box.style.display = '';
		};
		ta.addEventListener('input', function () {
			var pos = ta.selectionStart;
			var m = /(^|\s)@([^\s@]{0,24})$/.exec(ta.value.slice(0, pos));
			if (!m) {
				close();
				return;
			}
			mn.start = pos - m[2].length - 1;
			clearTimeout(mn.tmr);
			var q = m[2], seq = ++mn.seq;
			mn.tmr = setTimeout(function () {
				api('mention?room=' + (roomFn() || 0) + '&q=' + encodeURIComponent(q)).then(function (d) {
					if (seq !== mn.seq || mn.start < 0) {
						return;
					}
					mn.list = d.users || [];
					mn.i = 0;
					draw();
				}, function () {});
			}, 120);
		});
		ta.addEventListener('blur', function () {
			setTimeout(close, 150);
		});
		host.addEventListener('keydown', function (e) {
			if (!mn.list.length || box.style.display === 'none') {
				return;
			}
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				mn.i = (mn.i + (e.key === 'ArrowDown' ? 1 : mn.list.length - 1)) % mn.list.length;
				draw();
			} else if (e.key === 'Enter' || e.key === 'Tab') {
				pick(mn.list[mn.i]);
			} else if (e.key === 'Escape') {
				close();
			} else {
				return;
			}
			e.preventDefault();
			e.stopPropagation();
		}, true);
		return {
			ids: function (text) {
				var lt = text.toLowerCase();
				return Object.keys(picked).filter(function (nm) {
					return lt.indexOf('@' + nm.toLowerCase()) >= 0;
				}).map(function (nm) {
					return picked[nm];
				});
			},
			reset: function () {
				picked = {};
			}
		};
	};
	// vlákno: hlavná správa, odpovede a pole na písanie; obnovuje sa každé 4 s, kým je otvorené
	var thSeq = 0;
	var openThread = function (rootId) {
		var my = ++thSeq;
		openView('🧵 Vlákno', function (box) {
			box.innerHTML = '';
			box.classList.add('myc-thv');
			var head = el('div', 'myc-th-root myc-msgs');
			var cnt = el('div', 'myc-th-cnt');
			var list = el('div', 'myc-msgs myc-th-list');
			box.appendChild(head);
			box.appendChild(cnt);
			box.appendChild(list);
			list.appendChild(el('div', 'myc-empty', 'Načítavam…'));
			var last = 0, prev = null, rid = 0, r0 = null;
			var setCnt = function (n) {
				cnt.textContent = n ? n + (n === 1 ? ' odpoveď' : n < 5 ? ' odpovede' : ' odpovedí') : 'Zatiaľ bez odpovedí – začni debatu';
			};
			var alive = function () {
				return my === thSeq && S.set && document.body.contains(box);
			};
			var add = function (arr) {
				var emp = list.querySelector('.myc-empty');
				if (emp && arr.length) {
					emp.remove();
				}
				var stick = body.scrollHeight - body.scrollTop - body.clientHeight < 120;
				arr.forEach(function (m) {
					if (m.id <= last) {
						return;
					}
					list.appendChild(msgNode(m, prev));
					prev = m;
					last = m.id;
				});
				if (arr.length && stick) {
					body.scrollTop = body.scrollHeight;
				}
			};
			var load = function () {
				return api('thread/' + rootId + (last ? '?after=' + last : '')).then(function (d) {
					if (!alive()) {
						return;
					}
					rid = d.room;
					r0 = roomById(rid);
					if (!last && ta && !ta.value && !ted && thDraftK()) {
						ta.value = Draft.get(thDraftK());
					}
					var root = Object.assign({}, d.root, { _inTh: true });
					if (!head.firstChild || head.firstChild.dataset.ed !== edSig(root)) {
						head.innerHTML = '';
						head.appendChild(msgNode(root, null));
						headTitle.textContent = '🧵 Vlákno · ' + (r0 ? r0.name : '');
					}
					setCnt(d.root.th);
					if (!last && !d.messages.length) {
						list.innerHTML = '';
					}
					add(d.messages);
					(d.edited || []).forEach(function (m) {
						var n = list.querySelector('[data-id="' + m.id + '"]');
						if (n && n.dataset.ed !== edSig(m)) {
							var nr = msgNode(m, null);
							nr.classList.toggle('cont', n.classList.contains('cont'));
							n.replaceWith(nr);
						}
					});
				});
			};
			load().then(function () {
				body.scrollTop = body.scrollHeight;
			}, function (e) {
				list.innerHTML = '';
				list.appendChild(el('div', 'myc-empty', e.message));
			});
			var tick = setInterval(function () {
				if (!alive()) {
					clearInterval(tick);
					return;
				}
				if (!document.hidden) {
					load().catch(function () {});
				}
			}, 4000);
			var bar = el('div', 'myc-th-bar');
			if (S.me && !S.me.guest) {
				var ta = el('textarea', 'myc-in');
				ta.rows = 2;
				ta.placeholder = 'Odpovedať vo vlákne…';
				fmtBar(ta);
				// rozpísaná odpoveď vo vlákne (0.87.1): kľúč t+id koreňovej správy, nie v šifrovaných a pri úprave
				// (miestnosť je známa až po prvom načítaní – obnoví sa v load)
				var thDraftK = function () {
					return r0 && !r0.e2ee ? 't' + rootId : '';
				};
				var sb = el('button', 'myc-btn', '➤');
				sb.type = 'button';
				sb.title = 'Odoslať';
				var ac = menAC(ta, bar, function () {
					return rid;
				});
				Emo.ac(ta, bar);
				// úprava mojej správy vo vlákne: ✏️ alebo šípka hore v prázdnom poli, Enter uloží, Esc zruší
				var ted = null;
				var tedBar = el('div', 'myc-editbar');
				tedBar.style.display = 'none';
				bar.appendChild(tedBar);
				var thMine = function () {
					return Array.prototype.slice.call(box.querySelectorAll('.myc-m.mine')).filter(function (r) {
						return r._m && r._m.id > 0 && !r._m.del && !r._m.poll && (!r._m.e2e || r.dataset.plain !== undefined);
					}).reverse();
				};
				var tedStop = function () {
					if (ted && ted.row) {
						ted.row.classList.remove('editing');
					}
					ted = null;
					tedBar.style.display = 'none';
					sb.textContent = '➤';
					sb.title = 'Odoslať';
					ta.value = thDraftK() ? Draft.get(thDraftK()) : '';
				};
				var tedAt = function (i) {
					var rows = thMine();
					if (i < 0) {
						tedStop();
						return;
					}
					if (i >= rows.length) {
						return;
					}
					if (ted && ted.row) {
						ted.row.classList.remove('editing');
					}
					var r = rows[i];
					ted = { i: i, row: r, m: r._m };
					r.classList.add('editing');
					r.scrollIntoView({ block: 'nearest' });
					ta.value = r._m.e2e ? r.dataset.plain : splitFwd(r._m.text).t;
					tedBar.textContent = '';
					tedBar.appendChild(el('span', '', '✏️ Upravuješ správu z ' + hhmm(r._m.t) + ' · Enter uloží, Esc zruší'));
					var x = el('button', '', '✕');
					x.type = 'button';
					x.title = 'Zrušiť úpravu';
					x.addEventListener('click', function () {
						tedStop();
						ta.focus();
					});
					tedBar.appendChild(x);
					tedBar.style.display = '';
					sb.textContent = '✔';
					sb.title = 'Uložiť úpravu';
					ta.focus();
					ta.setSelectionRange(ta.value.length, ta.value.length);
				};
				S.thEditRow = function (row) {
					if (!alive()) {
						return;
					}
					var i = thMine().indexOf(row);
					if (i < 0) {
						toast('Túto správu tu upraviť nejde (šifrovanú správu treba najprv otvoriť v tomto prehliadači).');
						return;
					}
					tedAt(i);
				};
				var tedSave = function (text) {
					var ed = ted;
					var old = ed.m.e2e ? ed.row.dataset.plain : splitFwd(ed.m.text).t;
					tedStop();
					if (text === old) {
						return;
					}
					(ed.m.e2e ? E2E.encrypt(ed.m.room || rid, text).then(function (x3) {
						return api('messages/' + ed.m.id + '/edit', { method: 'POST', body: { text: x3.payload, e2e: 1 } });
					}) : api('messages/' + ed.m.id + '/edit', { method: 'POST', body: { text: text } })).then(function (m2) {
						var n = box.querySelector('[data-id="' + m2.id + '"]');
						if (n) {
							var inHead = head.contains(n);
							var nr = msgNode(inHead ? Object.assign({}, m2, { _inTh: true }) : m2, null);
							nr.classList.toggle('cont', n.classList.contains('cont'));
							n.replaceWith(nr);
						}
					}, function (err) {
						toast(err.message);
						if (!ta.value) {
							ta.value = text;
						}
					});
				};
				var send = function () {
					var text = smileys(ta.value.trim());
					if (ted) {
						if (!text) {
							toast('Prázdna správa sa neuloží. Ak ju chceš odstrániť, zmaž ju.');
							return;
						}
						tedSave(text);
						return;
					}
					if (!text || sb.disabled) {
						return;
					}
					sb.disabled = true;
					var men = ac.ids(text);
					(r0 && r0.e2ee ? E2E.encrypt(rid, text).then(function (x2) {
						if (x2.missing.length) {
							toast('Bez kľúča (správu neprečíta, kým neotvorí chat): ' + x2.missing.join(', '));
						}
						return api('messages', { method: 'POST', body: { room: rid, text: x2.payload, e2e: 1, thread: rootId, men: men } });
					}) : api('messages', { method: 'POST', body: { room: rid, text: text, thread: rootId, men: men } })).then(function () {
						ac.reset();
						ta.value = '';
						if (thDraftK()) {
							Draft.set(thDraftK(), '');
						}
						sb.disabled = false;
						ta.focus();
						return load();
					}, function (e) {
						sb.disabled = false;
						toast(e.message);
					});
				};
				sb.addEventListener('click', send);
				ta.addEventListener('input', function () {
					if (thDraftK() && !ted) {
						Draft.set(thDraftK(), ta.value);
					}
				});
				ta.addEventListener('keydown', function (e) {
					var es = myPrefs().enter_send === undefined || +myPrefs().enter_send;
					if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (es || e.ctrlKey)) {
						e.preventDefault();
						send();
					} else if (e.key === 'ArrowUp' && (ted || !ta.value) && !e.shiftKey) {
						e.preventDefault();
						tedAt(ted ? ted.i + 1 : 0);
					} else if (e.key === 'ArrowDown' && ted && !e.shiftKey) {
						e.preventDefault();
						tedAt(ted.i - 1);
					} else if (e.key === 'Escape' && ted) {
						e.preventDefault();
						e.stopPropagation();
						tedStop();
					}
				});
				bar.appendChild(ta);
				bar.appendChild(sb);
				setTimeout(function () {
					ta.focus();
				}, 100);
			}
			var bk = el('button', 'myc-btn myc-btn2', '‹ Späť do miestnosti');
			bk.type = 'button';
			bk.addEventListener('click', closeSettings);
			bar.appendChild(bk);
			box.appendChild(bar);
		});
	};
	// zmienky: správy, v ktorých ma niekto spomenul @menom (posledných 60)
	var openMentions = function () {
		openView('@ Spomenuli ma', function (box) {
			box.innerHTML = '';
			box.appendChild(el('p', 'myc-hint', 'Správy, v ktorých ťa niekto spomenul @menom. Nové sú zvýraznené; prečítané sú, keď otvoríš miestnosť.'));
			var lw = el('div', 'myc-sres myc-menl');
			lw.appendChild(el('div', 'myc-empty', 'Načítavam…'));
			box.appendChild(lw);
			api('mentions').then(function (d) {
				lw.innerHTML = '';
				if (!d.items.length) {
					lw.appendChild(el('div', 'myc-empty', 'Zatiaľ ťa nikto nespomenul. Keď niekto napíše @' + S.me.name + ', uvidíš to tu.'));
					return;
				}
				d.items.forEach(function (it) {
					var b = el('button', 'myc-mnit' + (it.new ? ' new' : ''));
					b.type = 'button';
					b.appendChild(avatarEl(it.user, 'myc-av'));
					var sp = el('span', 'tx');
					var hd = el('small');
					hd.textContent = it.user.name + ' · ' + it.rn + (it.thr ? ' · 🧵 vo vlákne' : '') + ' · ' + new Date(it.t * 1000).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
					sp.appendChild(hd);
					var tx = el('span', 'q');
					if (it.e2e) {
						tx.textContent = '🔐 …';
						E2E.decrypt(it.text).then(function (pl) {
							tx.textContent = pl === null ? '🔐 Šifrovaná správa (v tomto prehliadači ju neprečítaš)' : unwrapReply(pl).t;
						});
					} else {
						tx.textContent = splitFwd(it.text).t || it.text;
					}
					sp.appendChild(tx);
					b.appendChild(sp);
					b.addEventListener('click', function () {
						goRoom(it.room);
						if (it.thr) {
							setTimeout(function () {
								openThread(it.thr);
							}, 400); // zmienka vo vlákne: otvorí rovno vlákno
						}
					});
					lw.appendChild(b);
				});
			}, function (e) {
				lw.innerHTML = '';
				lw.appendChild(el('div', 'myc-empty', e.message));
			});
			var bar = el('div', 'myc-setbar');
			vBtn(bar, 'Hotovo', 'myc-btn2', closeSettings);
			box.appendChild(bar);
		});
	};
	// vyhľadávanie v správach: v tejto miestnosti alebo všade, voliteľne od koho a za aké obdobie
	var srchState = { q: '', all: false, from: '', days: 0 };
	var openSearch = function (rid) {
		var r0 = roomById(rid);
		openView('🔍 Hľadať v správach', function (box) {
			box.innerHTML = '';
			var f = el('div', 'myc-srch');
			var qi = el('input', 'myc-in');
			qi.type = 'search';
			qi.placeholder = 'Čo hľadáš? (bez diakritiky stačí)';
			qi.value = srchState.q;
			f.appendChild(qi);
			var row = el('div', 'opts');
			var scope = el('div', 'myc-chips');
			var mkChip = function (wrap, label, on, fn) {
				var b = el('button', 'myc-chip' + (on ? ' on' : ''), label);
				b.type = 'button';
				b.addEventListener('click', function () {
					wrap.querySelectorAll('.myc-chip').forEach(function (x) {
						x.classList.remove('on');
					});
					b.classList.add('on');
					fn();
					go();
				});
				wrap.appendChild(b);
			};
			if (r0 && !r0.e2ee) {
				mkChip(scope, (r0.kind === 'dm' ? '✉️ ' : (r0.icon || '#') + ' ') + (r0.kind === 'dm' && r0.other ? r0.other.name : r0.name), !srchState.all, function () {
					srchState.all = false;
				});
			} else {
				srchState.all = true;
			}
			mkChip(scope, '🌐 Všade', srchState.all, function () {
				srchState.all = true;
			});
			row.appendChild(scope);
			var time = el('div', 'myc-chips');
			[[0, 'Kedykoľvek'], [1, 'Dnes'], [7, '7 dní'], [30, '30 dní']].forEach(function (o) {
				mkChip(time, o[1], srchState.days === o[0], function () {
					srchState.days = o[0];
				});
			});
			row.appendChild(time);
			f.appendChild(row);
			var fi = el('input', 'myc-in');
			fi.type = 'text';
			fi.placeholder = 'Od koho (meno, nepovinné)';
			fi.value = srchState.from;
			f.appendChild(fi);
			box.appendChild(f);
			var res = el('div', 'myc-sres');
			box.appendChild(res);
			var seq = 0;
			var tmr = 0;
			var mark = function (node, text, words) {
				// zvýraznenie hľadaných slov (porovnanie bez diakritiky)
				var norm = function (s) {
					return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
				};
				var nt = norm(text);
				var hits = [];
				(words || []).forEach(function (w) {
					var i = 0;
					while (w && (i = nt.indexOf(w, i)) >= 0) {
						hits.push([i, i + w.length]);
						i += w.length;
					}
				});
				hits.sort(function (a, b) {
					return a[0] - b[0];
				});
				var pos = 0;
				hits.forEach(function (h) {
					if (h[0] < pos) {
						return;
					}
					node.appendChild(document.createTextNode(text.slice(pos, h[0])));
					node.appendChild(el('mark', '', text.slice(h[0], h[1])));
					pos = h[1];
				});
				node.appendChild(document.createTextNode(text.slice(pos)));
			};
			var ctx = function (it, words, holder) {
				holder.innerHTML = '';
				holder.appendChild(el('div', 'myc-empty', 'Načítavam okolie…'));
				api('search/ctx/' + it.id).then(function (d) {
					holder.innerHTML = '';
					var ml = el('div', 'myc-msgs myc-ctx');
					var prev = null;
					d.messages.forEach(function (m) {
						var n = msgNode(m, prev);
						n.querySelectorAll('.act').forEach(function (a) {
							a.remove();
						});
						if (m.hit) {
							n.classList.add('hit');
						}
						ml.appendChild(n);
						prev = m;
					});
					holder.appendChild(ml);
					var ob = el('button', 'myc-btn', 'Otvoriť ' + (it.rn.indexOf('Súkromne') === 0 ? 'rozhovor' : it.rn));
					ob.type = 'button';
					ob.addEventListener('click', function () {
						goRoom(d.room);
					});
					holder.appendChild(ob);
					var hn = ml.querySelector('.hit');
					if (hn) {
						hn.scrollIntoView({ block: 'center' });
					}
				}, function (e) {
					holder.innerHTML = '';
					holder.appendChild(el('div', 'myc-empty', e.message));
				});
			};
			var go = function () {
				clearTimeout(tmr);
				srchState.q = qi.value.trim();
				srchState.from = fi.value.trim();
				if (srchState.q.length < 2 && srchState.from.length < 2) {
					res.innerHTML = '';
					res.appendChild(el('div', 'myc-empty', 'Napíš aspoň 2 znaky. Hľadá sa bez ohľadu na diakritiku a veľké písmená. Šifrované správy 🔐 sa nedajú hľadať.'));
					return;
				}
				var my = ++seq;
				res.innerHTML = '';
				res.appendChild(el('div', 'myc-empty', 'Hľadám…'));
				var qs = 'search?q=' + encodeURIComponent(srchState.q) + '&room=' + (srchState.all || !r0 ? 0 : rid) + '&days=' + srchState.days + (srchState.from ? '&from=' + encodeURIComponent(srchState.from) : '');
				api(qs).then(function (d) {
					if (my !== seq) {
						return;
					}
					res.innerHTML = '';
					if (!d.items.length) {
						res.appendChild(el('div', 'myc-empty', 'Nič sa nenašlo' + (d.scanned ? ' (prehľadaných ' + d.scanned + ' správ).' : '.')));
						return;
					}
					res.appendChild(el('div', 'myc-shead', 'Nájdené: ' + d.items.length + (d.more ? '+ (najnovšie)' : '')));
					d.items.forEach(function (it) {
						var w = el('div', 'myc-sitem');
						var hd = el('div', 'h');
						hd.appendChild(avatarEl({ name: it.user.name, av: it.user.av }, 'myc-av'));
						hd.appendChild(el('b', '', it.user.name));
						hd.appendChild(el('span', 'rm', it.ri + ' ' + it.rn));
						hd.appendChild(el('span', 'tm', new Date(it.t * 1000).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })));
						w.appendChild(hd);
						var tx = el('div', 'x');
						mark(tx, it.text, d.words);
						w.appendChild(tx);
						var holder = el('div', 'cx');
						w.appendChild(holder);
						w.addEventListener('click', function (ev) {
							if (ev.target.closest('.cx')) {
								return;
							}
							if (w.classList.toggle('open')) {
								ctx(it, d.words, holder);
							} else {
								holder.innerHTML = '';
							}
						});
						res.appendChild(w);
					});
				}, function (e) {
					if (my === seq) {
						res.innerHTML = '';
						res.appendChild(el('div', 'myc-empty', e.message));
					}
				});
			};
			var later = function () {
				clearTimeout(tmr);
				tmr = setTimeout(go, 450);
			};
			qi.addEventListener('input', later);
			fi.addEventListener('input', later);
			qi.addEventListener('keydown', function (e) {
				if (e.key === 'Enter') {
					go();
				}
			});
			var bar = el('div', 'myc-setbar');
			vBtn(bar, 'Späť', 'myc-btn2', closeSettings);
			box.appendChild(bar);
			go();
			setTimeout(function () {
				qi.focus();
			}, 50);
		});
	};
	document.addEventListener('visibilitychange', function () {
		if (document.hidden && S.flushSettings) {
			S.flushSettings();
		}
	});
	// klávesové skratky: predvolené, dajú sa zmeniť v Nastaveniach (pamätajú sa v tomto prehliadači)
	var Keys = {
		def: { find: 'Ctrl+KeyF', mute: 'Ctrl+Shift+KeyM', deaf: 'Ctrl+Shift+KeyD', up: 'Alt+ArrowUp', down: 'Alt+ArrowDown', unread: 'Alt+Shift+ArrowDown', walkie: 'Alt+KeyW', settings: 'Ctrl+Comma' },
		names: { find: 'Hľadať v správach', mute: 'Stlmiť alebo zapnúť mikrofón v hovore', deaf: 'Vypnúť alebo zapnúť zvuk hovoru', up: 'Predchádzajúca miestnosť v zozname', down: 'Ďalšia miestnosť v zozname', unread: 'Ďalšia miestnosť s neprečítanými správami', walkie: 'Otvoriť vysielačku', settings: 'Otvoriť nastavenia' },
		map: function () {
			var m = {};
			try {
				m = JSON.parse(store.get('keys') || '{}') || {};
			} catch (e) {}
			var o = {};
			Object.keys(Keys.def).forEach(function (k) {
				o[k] = m[k] !== undefined ? m[k] : Keys.def[k];
			});
			return o;
		},
		save: function (m) {
			store.set('keys', JSON.stringify(m));
		},
		combo: function (e) {
			return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + e.code;
		},
		label: function (c) {
			if (!c) {
				return '—';
			}
			var N = { Comma: ',', Period: '.', Slash: '/', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Escape: 'Esc' };
			return c.split('+').map(function (p) {
				return N[p] || (p === 'Ctrl' || p === 'Alt' || p === 'Shift' ? p : Dev.keyName(p));
			}).join(' + ');
		},
		run: function (k) {
			var r = roomById(S.room);
			if (k === 'find') {
				if (!S.room || !r || r.e2ee) {
					return false;
				}
				openSearch(S.room);
			} else if (k === 'mute' || k === 'deaf') {
				var cb = Call.box && Call.room && Call.box.querySelector('[data-c="' + (k === 'mute' ? 'mic' : 'deaf') + '"]');
				if (!cb) {
					return false;
				}
				cb.click();
			} else if (k === 'up' || k === 'down') {
				var list = Array.prototype.slice.call(root.querySelectorAll('.myc-room[data-rid]'));
				if (!list.length) {
					return false;
				}
				var i = list.findIndex(function (b) {
					return +b.dataset.rid === S.room;
				});
				var nx = list[(i + (k === 'up' ? -1 : 1) + list.length) % list.length];
				goRoom(+nx.dataset.rid);
			} else if (k === 'unread') {
				var u = S.rooms.filter(function (x) {
					return x.unread > 0 && x.id !== S.room && !x.hid && !x.muted;
				})[0];
				if (!u) {
					toast('Žiadne neprečítané správy.');
					return true;
				}
				goRoom(u.id);
			} else if (k === 'walkie') {
				WT.open();
			} else if (k === 'settings') {
				if (!S.me || S.me.guest) {
					return false;
				}
				openSettings();
			}
			return true;
		}
	};
	document.addEventListener('keydown', function (e) {
		if (Dev.capture || !S.open || e.repeat) {
			return;
		}
		var c = Keys.combo(e);
		var m = Keys.map();
		var hit = Object.keys(m).filter(function (k) {
			return m[k] && m[k] === c;
		})[0];
		if (!hit || (!APP && hit === 'find')) {
			return;
		}
		// v poli na písanie len skratky s Ctrl alebo Alt
		var tg = e.target;
		if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName)) && !(e.ctrlKey || e.metaKey || e.altKey)) {
			return;
		}
		if (S.set && hit !== 'settings' && hit !== 'mute' && hit !== 'deaf') {
			return;
		}
		if (Keys.run(hit)) {
			e.preventDefault();
		}
	});
	var vSec = function (box, title) {
		var s = el('section', 'myc-sec');
		if (title) {
			var h = el('h4');
			h.textContent = title;
			s.appendChild(h);
		}
		box.appendChild(s);
		return s;
	};
	// žiadosť o vstup do kanála so schválením
	var jrSent = function (d) {
		if (d && d.pending) {
			toast('Žiadosť o vstup do kanála ' + d.name + ' je odoslaná. Keď ju zakladateľ alebo moderátor prijme, kanál sa ti objaví v zozname.');
			return true;
		}
		return false;
	};
	var jrCancel = function (cid, done) {
		api('channels/' + cid + '/joinreq', { method: 'POST', body: { do: 'cancel' } }).then(function () {
			toast('Žiadosť je zrušená.');
			done();
		}, function (e) {
			toast(e.message);
		});
	};
	var vBtn = function (parent, text, cls, fn) {
		var b = el('button', 'myc-btn ' + (cls || ''));
		b.type = 'button';
		b.textContent = text;
		b.addEventListener('click', fn);
		parent.appendChild(b);
		return b;
	};
	// 0.75.1: na dotykovom telefóne sa tlačidlá pri správe neukazujú ako lišta (nezmestila sa a prekrývala ďalšiu správu),
	// ale ťuknutím na správu sa zdola vysunie ponuka s rovnakými akciami (klikne na pôvodné tlačidlo)
	var compactAct = function (a, row) {
		var keep = [a.querySelector('.myc-like'), a.querySelector('.myc-rpb')].filter(Boolean);
		var rest = Array.prototype.filter.call(a.children, function (c) {
			return keep.indexOf(c) < 0;
		});
		a.classList.add('myc-actc');
		if (rest.length < 2) {
			return; // jedna akcia navyše: ostane priamo v lište
		}
		var menu = el('div', 'myc-amenu');
		rest.forEach(function (b) {
			b.dataset.l = String(b.title || b.getAttribute('aria-label') || '').replace(/\s*\(.*$/, '').replace(/\s+–.*$/, '').trim();
			menu.appendChild(b);
			b.addEventListener('click', function () {
				a.classList.remove('open');
			});
		});
		var mb = el('button', 'myc-amore', '⋯');
		mb.type = 'button';
		mb.title = 'Ďalšie akcie';
		mb.setAttribute('aria-label', 'Ďalšie akcie');
		mb.setAttribute('aria-haspopup', 'menu');
		mb.addEventListener('click', function (e) {
			e.stopPropagation();
			var open = !a.classList.contains('open');
			document.querySelectorAll('.myc-actc.open').forEach(function (o) {
				o.classList.remove('open');
			});
			if (open) {
				// pri spodnom okraji okna sa menu otvorí nahor
				var box = row.closest('.myc-msgs');
				var rb = a.getBoundingClientRect();
				var lim = box ? box.getBoundingClientRect().bottom : window.innerHeight;
				a.classList.toggle('up', lim - rb.bottom < 260);
				a.classList.add('open');
			}
		});
		a.appendChild(mb);
		a.appendChild(menu);
		// 1.0.11: menu sa nezavrie hneď pri odchode myšou (cestou na menu cez medzeru) – až po chvíli, ak sa myš nevráti
		var lt = 0;
		var stay = function () {
			clearTimeout(lt);
		};
		var leave = function () {
			clearTimeout(lt);
			lt = setTimeout(function () {
				a.classList.remove('open');
			}, 450);
		};
		row.addEventListener('mouseleave', leave);
		row.addEventListener('mouseenter', stay);
		menu.addEventListener('mouseenter', stay);
		menu.addEventListener('mouseleave', leave);
	};
	document.addEventListener('click', function (e) {
		if (!e.target.closest || !e.target.closest('.myc-actc')) {
			document.querySelectorAll('.myc-actc.open').forEach(function (o) {
				o.classList.remove('open');
			});
		}
	});
	var ActSheet = {
		box: null,
		hist: false,
		isTouch: function () {
			return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
		},
		close: function (fromPop) {
			var b = ActSheet.box;
			if (!b) {
				return;
			}
			ActSheet.box = null;
			b.classList.remove('on');
			setTimeout(function () {
				b.remove();
			}, 200);
			if (ActSheet.hist && !fromPop) {
				ActSheet.hist = false;
				try {
					history.back();
				} catch (e) {}
			}
			ActSheet.hist = false;
		},
		open: function (row) {
			ActSheet.close();
			var btns = Array.prototype.filter.call(row.querySelectorAll('.myc-bub .act button'), function (b) {
				return !b.closest('.myc-like') && !b.classList.contains('myc-amore');
			});
			var canRx = !!row.querySelector('.myc-bub .act .myc-rxb');
			if (!btns.length && !canRx) {
				return;
			}
			var m = row._m || {};
			var ov = el('div', 'myc-ash');
			var pn = el('div', 'myc-ashp');
			pn.setAttribute('role', 'dialog');
			pn.setAttribute('aria-label', 'Akcie pri správe');
			pn.appendChild(el('div', 'myc-ashg'));
			var pv = el('div', 'myc-ashq');
			var nm = el('b');
			nm.textContent = (m.user && m.user.name) || '';
			var tx = el('span');
			var raw = row.dataset.plain !== undefined ? row.dataset.plain : ((row.querySelector('.myc-bub .x') || {}).textContent || '');
			if (m.poll) {
				raw = '📊 ' + m.poll.q;
			}
			raw = fmtStrip(String(raw)).replace(/\s+/g, ' ').trim();
			tx.textContent = raw.length > 140 ? raw.slice(0, 140) + '…' : raw || '(príloha)';
			pv.appendChild(nm);
			pv.appendChild(tx);
			pn.appendChild(pv);
			if (canRx) {
				var rq = el('div', 'myc-ashr');
				quickRx().slice(0, 6).forEach(function (e) {
					var b = el('button');
					b.type = 'button';
					b.textContent = e;
					b.setAttribute('aria-label', 'Reagovať ' + e);
					b.addEventListener('click', function () {
						ActSheet.close();
						reactMsg(m, e);
					});
					rq.appendChild(b);
				});
				var plus = el('button', 'more', '＋');
				plus.type = 'button';
				plus.setAttribute('aria-label', 'Ďalšie smajlíky');
				plus.addEventListener('click', function () {
					ActSheet.close();
					setTimeout(function () {
						Emo.open(row.querySelector('.myc-bub') || row, function (v) {
							reactMsg(m, v);
						});
					}, 220);
				});
				rq.appendChild(plus);
				pn.appendChild(rq);
			}
			var ls = el('div', 'myc-ashl');
			btns.forEach(function (ob) {
				var lab = String(ob.title || ob.getAttribute('aria-label') || '').replace(/\s*\(.*$/, '').trim();
				if (!lab) {
					return;
				}
				var b = el('button', ob.classList.contains('myc-del') ? 'danger' : '');
				b.type = 'button';
				var ic = el('span', 'ic');
				ic.innerHTML = ob.innerHTML; // ikona z pôvodného tlačidla (vlastný obsah, nie text správy)
				var lt = el('span', 'lb');
				lt.textContent = lab;
				b.appendChild(ic);
				b.appendChild(lt);
				b.addEventListener('click', function () {
					ActSheet.close();
					setTimeout(function () {
						ob.click();
					}, 30);
				});
				ls.appendChild(b);
			});
			pn.appendChild(ls);
			ov.appendChild(pn);
			ov.addEventListener('click', function (e) {
				if (e.target === ov) {
					ActSheet.close();
				}
			});
			// potiahnutím dole sa zatvorí
			var y0 = null, dy = 0;
			pn.addEventListener('touchstart', function (e) {
				y0 = pn.scrollTop <= 0 ? e.touches[0].clientY : null;
				dy = 0;
			}, { passive: true });
			pn.addEventListener('touchmove', function (e) {
				if (y0 === null) {
					return;
				}
				dy = Math.max(0, e.touches[0].clientY - y0);
				pn.style.transform = 'translateY(' + dy + 'px)';
			}, { passive: true });
			pn.addEventListener('touchend', function () {
				if (y0 === null) {
					return;
				}
				y0 = null;
				pn.style.transform = '';
				if (dy > 70) {
					ActSheet.close();
				}
			});
			root.appendChild(ov);
			ActSheet.box = ov;
			requestAnimationFrame(function () {
				ov.classList.add('on');
			});
			try {
				history.pushState({ mycAsh: 1 }, '');
				ActSheet.hist = true;
			} catch (e) {}
		},
	};
	window.addEventListener('popstate', function () {
		if (ActSheet.box) {
			ActSheet.close(true);
		}
	});
	root.addEventListener('click', function (e) {
		if (!ActSheet.isTouch() || e.defaultPrevented) {
			return;
		}
		var row = e.target.closest('.myc-m');
		if (!row || !row.querySelector('.myc-bub') || row.closest('.myc-prev, .myc-ash')) {
			return;
		}
		if (e.target.closest('a, button, input, textarea, select, label, video, audio, img, iframe, .myc-poll, .myc-ev, .myc-vp, .myc-imga, .myc-pvimg, .myc-vidmsg, .myc-lcard, .myc-yt, .myc-rx, .myc-thb, .myc-exp, .myc-pvs, .myc-q, .myc-av, .n, .myc-file, .myc-spoil')) {
			return;
		}
		var sel = window.getSelection && String(window.getSelection());
		if (sel) {
			return;
		}
		ActSheet.open(row);
	});
	// kopírovanie do schránky bez vyskakovacích okien: najprv Clipboard API, inak skryté pole a execCommand
	var copyText = function (t, msg) {
		var fallback = function () {
			var ok = false;
			try {
				var h = document.createElement('textarea');
				h.value = t;
				h.setAttribute('readonly', '');
				h.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
				document.body.appendChild(h);
				var fx = document.activeElement;
				h.select();
				h.setSelectionRange(0, t.length);
				ok = document.execCommand('copy');
				h.remove();
				if (fx && fx.focus) {
					fx.focus({ preventScroll: true });
				}
			} catch (e) {}
			return ok;
		};
		var done = function (ok) {
			toast(ok ? msg || 'Skopírované.' : 'Kopírovanie sa nepodarilo, označ text a skopíruj ho ručne.');
			return ok;
		};
		if (navigator.clipboard && window.isSecureContext) {
			return navigator.clipboard.writeText(t).then(function () {
				return done(true);
			}, function () {
				return done(fallback());
			});
		}
		return Promise.resolve(done(fallback()));
	};
	var goRoom = function (id) {
		S.set = false;
		poll(true);
		setTimeout(function () {
			openRoom(id);
		}, 50);
	};

	// malý profil po kliku na meno alebo fotku: napísať súkromne, blokovať
	// karta profilu (okno Profil aj náhľad v nastaveniach): pás, fotka so stavom, meno, odznaky, o mne
	var ST_TXT = { online: '🟢 Online', away: '🌙 Som preč', dnd: '⛔ Nerušiť', off: '⚪ Offline' };
	var profileCard = function (u) {
		var pc = el('div', 'myc-pc');
		var bn = el('div', 'bn');
		bn.style.background = u.banner || (u.c ? 'linear-gradient(135deg,' + u.c + '55,' + u.c + ')' : 'linear-gradient(135deg,hsl(' + hue(u.name || '?') + ',60%,32%),hsl(' + hue(u.name || '?') + ',70%,58%))');
		pc.appendChild(bn);
		var hd = el('div', 'hd');
		var aw = el('div', 'aw');
		aw.appendChild(avatarEl({ name: u.name, av: u.av }, 'myc-av myc-pcav'));
		aw.appendChild(el('span', 'myc-pdot st-' + (u.st || 'off'), ''));
		aw.lastChild.title = (ST_TXT[u.st] || '').replace(/^\S+ /, '');
		hd.appendChild(aw);
		pc.appendChild(hd);
		var nm = el('div', 'nm');
		var b = el('b', u.f ? 'myc-f-' + u.f : '');
		b.textContent = u.name;
		if (u.c) {
			userCol(b, u.c);
		}
		nm.appendChild(b);
		nm.appendChild(el('small', '', ST_TXT[u.st] || ''));
		pc.appendChild(nm);
		if (u.sx) {
			pc.appendChild(el('div', 'sx', '💬 ' + u.sx));
		}
		if (u.badges && u.badges.length) {
			var bd = el('div', 'bd');
			u.badges.forEach(function (x) {
				var bg = el('span', 'myc-pbadge', x[0] + ' ' + x[1]);
				bg.title = x[2] || '';
				bd.appendChild(bg);
			});
			pc.appendChild(bd);
		}
		pc.acts = el('div', 'acts');
		pc.appendChild(pc.acts);
		var ab = el('div', 'ab');
		if (u.locked) {
			ab.appendChild(el('p', 'bio none', '🔒 ' + (u.locked === 'friends' ? 'Celý profil vidia len jeho priatelia.' : 'Celý profil vidia len prihlásení.')));
			pc.appendChild(ab);
			return pc;
		}
		var cm = u.common;
		var hasCm = cm && (cm.channels.length || cm.friends.length || cm.dm);
		var panes = [['O mne', ab]];
		if (hasCm) {
			var cmN = cm.channels.length + cm.friends.length;
			var cp = el('div', 'ab cm');
			var sec = function (title) {
				cp.appendChild(el('h4', '', title));
				var w = el('div', 'cml');
				cp.appendChild(w);
				return w;
			};
			if (cm.dm) {
				var dmB = el('button', 'cmi', '💬 Váš súkromný rozhovor');
				dmB.type = 'button';
				dmB.addEventListener('click', function () {
					goRoom(cm.dm);
				});
				sec('Rozhovor').appendChild(dmB);
			}
			if (cm.channels.length) {
				var cw = sec('Spoločné kanály (' + cm.channels.length + ')');
				cm.channels.forEach(function (c) {
					var x = el('button', 'cmi');
					x.type = 'button';
					x.appendChild(el('i', '', c.icon));
					x.appendChild(document.createTextNode(' ' + c.name));
					x.addEventListener('click', function () {
						goRoom(c.id);
					});
					cw.appendChild(x);
				});
			}
			if (cm.friends.length) {
				var fw = sec('Spoloční priatelia (' + cm.friends.length + ')');
				cm.friends.forEach(function (f) {
					var x = el('button', 'cmi');
					x.type = 'button';
					x.appendChild(avatarEl(f, 'myc-av'));
					x.appendChild(document.createTextNode(' ' + f.name));
					x.addEventListener('click', function () {
						openProfile(f.id);
					});
					fw.appendChild(x);
				});
			}
			panes.push(['Spoločné' + (cmN ? ' (' + cmN + ')' : ''), cp]);
		}
		if (u.act) {
			// aktivita (len keď ju človek zapne v súkromí)
			var ap = el('div', 'ab act');
			var A = u.act;
			var grid = el('div', 'stats');
			ap.appendChild(grid);
			var g = function (big, small) {
				var x = el('div', 'st');
				x.appendChild(el('b', '', String(big)));
				x.appendChild(el('small', '', small));
				grid.appendChild(x);
			};
			g(A.total, 'správ celkom');
			g(A.d30, 'správ za 30 dní');
			g(A.days, A.days === 1 ? 'deň v chate' : 'dní v chate');
			if (A.rx) {
				g(A.rx, 'najčastejšia reakcia');
			}
			if (A.call) {
				// čas v hlasových hovoroch
				var dur = function (sec) {
					var h = Math.floor(sec / 3600), mi = Math.floor(sec % 3600 / 60);
					return h ? h + ' h ' + (mi ? mi + ' min' : '') : (mi || (sec ? 1 : 0)) + ' min';
				};
				g(dur(A.call), 'v hovoroch celkom');
				g(dur(A.call30 || 0), 'v hovoroch za 30 dní');
			}
			if (A.room) {
				var rb = el('button', 'cmi', '');
				rb.type = 'button';
				rb.appendChild(el('i', '', A.room.icon || '#'));
				rb.appendChild(document.createTextNode(' ' + A.room.name));
				rb.addEventListener('click', function () {
					goRoom(A.room.id);
				});
				ap.appendChild(el('h4', '', 'Najčastejšie píše v'));
				ap.appendChild(rb);
			}
			if (A.since) {
				ap.appendChild(el('p', 'since', 'Prvá správa ' + A.since));
			}
			panes.push(['Aktivita', ap]);
		}
		if (panes.length > 1) {
			var tabs = el('div', 'ptabs');
			pc.appendChild(tabs);
			panes.forEach(function (pn, i) {
				var tb = el('button', i ? '' : 'on', pn[0]);
				tb.type = 'button';
				if (i) {
					pn[1].style.display = 'none';
				}
				tb.addEventListener('click', function () {
					panes.forEach(function (q, j) {
						q[1].style.display = j === i ? '' : 'none';
						tabs.children[j].classList.toggle('on', j === i);
					});
				});
				tabs.appendChild(tb);
			});
			pc.extraPanes = panes.slice(1).map(function (q) {
				return q[1];
			});
		}
		if (panes.length < 2) {
			ab.appendChild(el('h4', '', 'O mne'));
		}
		if (u.bio) {
			ab.appendChild(el('p', 'bio', u.bio));
		} else {
			ab.appendChild(el('p', 'bio none', u.me ? 'Zatiaľ si o sebe nič nenapísal. Doplň to v ⚙ → Môj profil.' : 'O sebe zatiaľ nič nenapísal.'));
		}
		var facts = el('div', 'facts');
		var fact = function (i, t) {
			if (t) {
				facts.appendChild(el('span', '', i + ' ' + t));
			}
		};
		fact('📍', u.city);
		fact('📅', u.since ? 'Členom od ' + u.since : '');
		fact('🕒', u.st === 'off' && u.seen ? 'Naposledy ' + u.seen : '');
		if (facts.childNodes.length) {
			ab.appendChild(facts);
		}
		if (u.tags && u.tags.length) {
			var tg = el('div', 'tags');
			u.tags.forEach(function (t) {
				tg.appendChild(el('span', 'myc-tag', t));
			});
			ab.appendChild(tg);
		}
		pc.appendChild(ab);
		(pc.extraPanes || []).forEach(function (x) {
			pc.appendChild(x);
		});
		// súkromná poznámka: vidí ju len ten, kto ju píše
		if (u.common && S.me && !S.me.guest) {
			var nw = el('div', 'note');
			nw.appendChild(el('h4', '', '📝 Poznámka · vidíš len ty'));
			var ta = el('textarea', 'myc-in');
			ta.rows = 2;
			ta.maxLength = 300;
			ta.value = u.note || '';
			ta.placeholder = 'Klikni a pridaj poznámku, napr. sused z Liptova, hráme spolu snooker…';
			var last = ta.value;
			var tmr = 0;
			var saveNote = function () {
				clearTimeout(tmr);
				if (ta.value === last) {
					return;
				}
				var v = ta.value;
				api('user/' + u.id + '/note', { method: 'POST', body: { text: v } }).then(function () {
					last = v;
					nw.classList.add('ok');
					setTimeout(function () {
						nw.classList.remove('ok');
					}, 1200);
				}, function (e) {
					toast(e.message);
				});
			};
			ta.addEventListener('input', function () {
				clearTimeout(tmr);
				tmr = setTimeout(saveNote, 1200);
			});
			ta.addEventListener('blur', saveNote);
			nw.appendChild(ta);
			pc.appendChild(nw);
		}
		return pc;
	};
	// 0.97.0: zákaz v chate – formulár pre moderátora (správca a úroveň 4+)
	var BAN_DUR = [[3600, '1 hodina'], [86400, '24 hodín'], [604800, '7 dní'], [2592000, '30 dní'], [0, 'Natrvalo']];
	var banWhen = function (u) {
		return u ? 'do ' + new Date(u * 1000).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'natrvalo';
	};
	var openBan = function (who, name) {
		openView('Zakázať v chate', function (box) {
			box.innerHTML = '';
			box.appendChild(el('div', 'myc-empty', 'Načítavam…'));
			api('ban/' + encodeURIComponent(String(who))).then(function (d) {
				box.innerHTML = '';
				var s0 = vSec(box, d.name || name);
				if (d.denied) {
					s0.appendChild(el('p', 'myc-hint', d.denied));
					var db = el('div', 'myc-setbar');
					vBtn(db, 'Späť', 'myc-btn2', closeSettings);
					box.appendChild(db);
					return;
				}
				if (d.ban) {
					var cb = el('div', 'myc-bancur');
					cb.appendChild(el('b', '', d.ban.type === 'ban' ? '🚫 Má zákaz v chate ' + banWhen(d.ban.until) : '🔇 Má stlmené písanie ' + banWhen(d.ban.until)));
					if (d.ban.why) {
						cb.appendChild(el('span', '', 'Dôvod: ' + d.ban.why));
					}
					if (d.ban.by) {
						cb.appendChild(el('small', '', 'Dal: ' + d.ban.by));
					}
					s0.appendChild(cb);
				}
				var V = { type: d.ban ? d.ban.type : 'mute', dur: 86400, why: d.ban ? d.ban.why || '' : '', purge: false };
				var chips = function (opts, cur, fn) {
					var w = el('div', 'myc-chips');
					opts.forEach(function (o) {
						var b = el('button', 'myc-chip' + (o[0] === cur ? ' on' : ''));
						b.type = 'button';
						b.textContent = o[1];
						b.addEventListener('click', function () {
							w.querySelectorAll('.myc-chip').forEach(function (x) {
								x.classList.remove('on');
							});
							b.classList.add('on');
							fn(o[0]);
						});
						w.appendChild(b);
					});
					return w;
				};
				var s1 = vSec(box, d.ban ? 'Zmeniť zákaz' : 'Druh zákazu');
				var hint = el('small', 'myc-hint');
				var setHint = function () {
					hint.textContent = V.type === 'ban' ? 'Nevidí chat vôbec: miestnosti, kanály ani rozhovory. Hneď ho odpojí aj z hovoru. Hosťovi sa zablokuje aj nová prezývka z tej istej IP adresy.' : 'Chat číta, ale nemôže písať, reagovať, posielať obrázky ani hovoriť v hovore.';
				};
				s1.appendChild(chips([['mute', '🔇 Stlmiť (len čítať)'], ['ban', '🚫 Zakázať úplne']], V.type, function (v) {
					V.type = v;
					setHint();
				}));
				setHint();
				s1.appendChild(hint);
				s1.appendChild(el('span', 'myc-lbl', 'Na ako dlho'));
				s1.appendChild(chips(BAN_DUR, V.dur, function (v) {
					V.dur = v;
				}));
				var r = el('label', 'myc-row');
				r.appendChild(el('span', 'myc-lbl', 'Dôvod (uvidí ho)'));
				var wi = el('input', 'myc-in');
				wi.type = 'text';
				wi.maxLength = 200;
				wi.value = V.why;
				wi.placeholder = 'napr. urážky, spam, reklama';
				wi.addEventListener('input', function () {
					V.why = wi.value;
				});
				r.appendChild(wi);
				s1.appendChild(r);
				var pl = el('label', 'myc-row myc-banpurge');
				var pc = el('input');
				pc.type = 'checkbox';
				pc.addEventListener('change', function () {
					V.purge = pc.checked;
				});
				pl.appendChild(pc);
				pl.appendChild(el('span', '', 'Zmazať aj jeho správy z poslednej hodiny'));
				s1.appendChild(pl);
				var bar = el('div', 'myc-setbar');
				var send = function (type, btn) {
					btn.disabled = true;
					api('ban', { method: 'POST', body: { user: who, type: type, dur: V.dur, why: V.why, purge: type !== 'none' && V.purge ? 1 : 0 } }).then(function (x) {
						toast((type === 'none' ? '✅ ' : '🚫 ') + x.msg);
						closeSettings();
						poll(true);
					}, function (er) {
						btn.disabled = false;
						toast(er.message);
					});
				};
				var ok = vBtn(bar, d.ban ? 'Uložiť zmenu' : 'Potvrdiť zákaz', 'myc-banok', function () {
					send(V.type, ok);
				});
				if (d.ban) {
					var un = vBtn(bar, '✅ Zrušiť zákaz', 'myc-btn2', function () {
						send('none', un);
					});
				}
				vBtn(bar, 'Späť', 'myc-btn2', closeSettings);
				box.appendChild(bar);
				setTimeout(function () {
					wi.focus();
				}, 50);
			}, function (e) {
				box.innerHTML = '';
				box.appendChild(el('div', 'myc-empty', e.message));
			});
		});
	};
	// 0.97.1: nová verzia chatu na serveri – pásik s Obnoviť; skrytá karta sa obnoví sama (nie počas hovoru)
	var Upd = {
		ver: '',
		bar: null,
		busy: function () {
			return typeof Call !== 'undefined' && Call && Call.room;
		},
		go: function () {
			try {
				store.set('updmsg', String(C.version));
				store.set('updtry', Upd.ver);
			} catch (e) {}
			location.reload();
		},
		found: function (v) {
			if (Upd.ver === v) {
				return;
			}
			Upd.ver = v;
			Upd.again = store.get('updtry') === v; // už raz obnovené a stále stará (vyrovnávacia pamäť): len pásik, nie stále dookola
			if (document.hidden && !Upd.busy() && !Upd.again) {
				Upd.go();
				return;
			}
			if (!Upd.bar) {
				Upd.bar = el('div', 'myc-upd');
				Upd.bar.appendChild(el('span', '', '🔄 Je nová verzia chatu ' + String(v).split('.').slice(0, 3).join('.') + '.'));
				var b = el('button', '', 'Obnoviť teraz');
				b.type = 'button';
				b.addEventListener('click', Upd.go);
				Upd.bar.appendChild(b);
				Upd.place();
				// 1.0.58: pásik sa po prepnutí do rozhovoru stratil (hlavička sa prekreslí) – vrátiť ho späť
				setInterval(Upd.place, 2000);
			}
		},
		place: function () {
			if (!Upd.bar || Upd.bar.isConnected) {
				return;
			}
			var hd = panel.querySelector('.myc-head');
			if (hd && hd.parentNode) {
				hd.parentNode.insertBefore(Upd.bar, hd.nextSibling);
			}
		}
	};
	document.addEventListener('visibilitychange', function () {
		if (document.hidden && Upd.ver && !Upd.busy() && !Upd.again) {
			Upd.go();
		}
	});
	setTimeout(function () {
		var was = store.get('updmsg');
		if (was && was !== String(C.version)) {
			toast('✅ Chat je aktualizovaný na verziu ' + C.version + '. Novinky nájdeš v ⚙ → Plán a novinky.');
		}
		if (was) {
			store.set('updmsg', '');
		}
	}, 1500);
	// obrazovka pre človeka s úplným zákazom
	var XBan = {
		box: null,
		show: function (b) {
			if (!XBan.box) {
				XBan.box = el('div', 'myc-xban');
				XBan.box.setAttribute('role', 'alert');
				panel.appendChild(XBan.box);
				if (typeof Call !== 'undefined' && Call && Call.room && Call.leave) {
					try {
						Call.leave();
					} catch (e) {}
				}
			}
			var bx = XBan.box;
			bx.textContent = '';
			bx.appendChild(el('div', 'ic', '🚫'));
			bx.appendChild(el('h3', '', 'Máš zákaz v chate'));
			bx.appendChild(el('p', '', b.until ? 'Zákaz platí ' + banWhen(b.until) + '.' : 'Zákaz platí natrvalo.'));
			if (b.why) {
				bx.appendChild(el('p', 'why', 'Dôvod: ' + b.why));
			}
			bx.appendChild(el('small', '', 'Ak si myslíš, že ide o omyl, napíš správcovi webu.'));
		},
		hide: function () {
			if (XBan.box) {
				XBan.box.remove();
				XBan.box = null;
			}
		}
	};
	var openProfile = function (uid) {
		openView('Profil', function (box) {
			api('user/' + uid).then(function (u) {
				box.innerHTML = '';
				var pc = profileCard(u);
				box.appendChild(pc);
				var bar = pc.acts;
				if (!S.me || S.me.guest) {
					var lg = el('a', 'myc-btn', 'Prihlásiť sa a napísať');
					lg.href = C.login;
					bar.appendChild(lg);
					if (u.url && navigator.share) {
						vBtn(bar, '🔗 Zdieľať', 'myc-btn2', function () {
							navigator.share({ title: u.name, url: u.url }).catch(function () {});
						});
					}
				} else if (u.me) {
					vBtn(bar, '✏ Upraviť profil', '', function () {
						S.setPage = 'profil';
						openSettings();
					});
					if (u.url) {
						vBtn(bar, '🔗 Odkaz na profil', 'myc-btn2', function () {
							copyText(u.url);
						}).title = u.url;
					}
				} else {
					var pmB = vBtn(bar, '💬 Napísať', '', function () {
						pmB.disabled = true;
						api('dm', { method: 'POST', body: { user: u.id } }).then(function (r) {
							goRoom(r.id);
						}, function (e) {
							toast(e.message);
							pmB.disabled = false;
						});
					});
					if (!u.pm) {
						pmB.disabled = true;
						pmB.title = u.pmWhy;
					}
					if (u.snk && u.snk.url) {
						// výzva na partiu: len keď je práve v My Snookeri (otvorí hru a pošle mu pozvánku)
						vBtn(bar, '🎱 Vyzvať na partiu', '', function () {
							window.open(u.snk.url, '_blank', 'noopener');
						}).title = u.name + ' je práve v My Snookeri – otvorí sa hra a pošle mu pozvánku na partiu';
					}
					var frB = vBtn(bar, u.friend ? '✓ Priateľ' : '+ Priateľ', 'myc-btn2', function () {
						api('friend', { method: 'POST', body: { user: u.id, on: !u.friend } }).then(function (r) {
							toast(r.friend ? u.name + ' je medzi tvojimi priateľmi.' : u.name + ' už nie je medzi priateľmi.');
							poll(true);
							openProfile(uid);
						}, function (e) {
							toast(e.message);
						});
					});
					frB.title = u.friend ? 'Klik odoberie z priateľov' : 'Pridať medzi priateľov';
					if (!u.friend && u.frOk === false) {
						frB.disabled = true;
						frB.title = 'Tento človek si teraz nových priateľov nepridáva (jeho nastavenie súkromia).';
					}
					var more = vBtn(bar, '⋯', 'myc-btn2 myc-pmore', function () {
						menu.classList.toggle('on');
					});
					more.title = 'Ďalšie možnosti';
					var menu = el('div', 'myc-pmenu');
					var mi = function (t, fn) {
						var x = el('button', '', t);
						x.type = 'button';
						x.addEventListener('click', function () {
							menu.classList.remove('on');
							fn();
						});
						menu.appendChild(x);
					};
					if (u.url) {
						mi('🔗 Skopírovať odkaz na profil', function () {
							copyText(u.url);
						});
					}
					mi(u.ignored ? '👁 Prestať ignorovať' : '🙈 Ignorovať', function () {
						api('ignore', { method: 'POST', body: { user: u.id, on: !u.ignored } }).then(function (r) {
							if (S.me) {
								S.me.ignores = r.ignores;
							}
							toast(r.ignored ? u.name + ' je ignorovaný: jeho správy v miestnostiach a kanáloch sa ti skryjú, súkromné prídu potichu.' : u.name + ' už nie je ignorovaný.');
							openProfile(uid);
						}, function (e) {
							toast(e.message);
						});
					});
					mi(u.blocked ? '✅ Odblokovať' : '🚫 Blokovať', function () {
						api('block', { method: 'POST', body: { user: u.id, on: !u.blocked } }).then(function (r) {
							if (r.blocks && S.me) {
								S.me.blocks = r.blocks;
							}
							toast(r.blocked ? u.name + ' je zablokovaný: nenapíšete si súkromne a jeho správy v kanáloch sa ti skryjú.' : u.name + ' je odblokovaný.');
							openProfile(uid);
						}, function (e) {
							toast(e.message);
						});
					});
					if (u.ban && !u.ban.denied) {
						mi(u.ban.cur ? '🚫 Zákaz v chate: zmeniť alebo zrušiť' : '🚫 Zakázať v chate', function () {
							openBan(u.id, u.name);
						});
					}
					bar.appendChild(menu);
					if (!u.pm) {
						pc.insertBefore(el('small', 'myc-hint myc-pwhy', u.pmWhy), pc.acts.nextSibling);
					}
				}
				var bk = el('div', 'myc-setbar');
				vBtn(bk, 'Späť', 'myc-btn2', closeSettings);
				box.appendChild(bk);
			}, function (e) {
				box.innerHTML = '';
				box.appendChild(el('div', 'myc-empty', e.message));
			});
		});
	};

	// verejné kanály: pridať sa
	var openDiscover = function () {
		openView('Objaviť kanály', function (box) {
			api('channels').then(function (d) {
				box.innerHTML = '';
				var top = el('div', 'myc-setbar myc-setbar-top');
				if (d.canCreate) {
					vBtn(top, '+ Založiť kanál', '', function () {
						openChannelForm(null);
					});
				} else {
					top.appendChild(el('small', 'myc-hint', 'Kanály môžu zakladať používatelia od úrovne ' + d.level + ' (najviac ' + d.max + ').'));
				}
				box.appendChild(top);
				if (!d.channels.length) {
					box.appendChild(el('div', 'myc-empty', 'Zatiaľ tu nie je žiadny verejný kanál.'));
				}
				d.channels.forEach(function (c) {
					var it = el('div', 'myc-chan');
					var ic = el('i');
					ic.textContent = c.icon || '#';
					var tx = el('div');
					var bb = el('b');
					bb.textContent = c.name;
					tx.appendChild(bb);
					var sm = el('small');
					sm.textContent = (c.descr ? c.descr + ' · ' : '') + c.members + ' členov · založil ' + c.owner + (c.secret ? ' · ⏳ tajná komunikácia' : '') + (c.ro ? ' · 📢 len na čítanie' : '') + (c.approve ? ' · ✋ vstup so schválením' : '');
					tx.appendChild(sm);
					it.appendChild(ic);
					it.appendChild(tx);
					var member = !!roomById(c.id);
					if (!member && c.pending) {
						vBtn(it, '⏳ Žiadosť odoslaná · zrušiť', 'myc-btn2', function () {
							jrCancel(c.id, function () {
								openDiscover();
							});
						});
					} else {
						vBtn(it, member ? 'Otvoriť' : (c.approve ? 'Požiadať o vstup' : 'Pridať sa'), member ? 'myc-btn2' : '', function () {
							if (member) {
								goRoom(c.id);
								return;
							}
							api('channels/' + c.id + '/join', { method: 'POST', body: {} }).then(function (d) {
								if (jrSent(d)) {
									openDiscover();
									return;
								}
								toast('Si členom kanála ' + c.name + '.');
								goRoom(c.id);
							}, function (e) {
								toast(e.message);
							});
						});
					}
					box.appendChild(it);
				});
				var bar = el('div', 'myc-setbar');
				vBtn(bar, 'Späť do chatu', 'myc-btn2', closeSettings);
				box.appendChild(bar);
			}, function (e) {
				box.innerHTML = '';
				box.appendChild(el('div', 'myc-empty', e.message));
			});
		});
	};

	// založenie alebo úprava kanála (zakladateľ)
	var ICONS = ['#', '💬', '🎱', '🎮', '🎵', '📚', '⚽', '🏆', '🎬', '📷', '🍕', '🚗', '🐾', '💡', '🔧', '🌍', '❤️', '🔥', '⭐', '🎯'];
	var openChannelForm = function (info) {
		openView(info ? 'Upraviť kanál' : 'Nový kanál', function (box) {
			var go = function (keeps) {
				box.innerHTML = '';
				var V = info ? { name: info.name, descr: info.descr, icon: info.icon || '#', vis: info.vis, ro: info.ro, secret: info.secret, keep: info.keep || 86400, e2ee: info.e2ee, approve: !!info.approve } : { name: '', descr: '', icon: '#', vis: 'public', ro: false, secret: false, keep: 86400, e2ee: false, approve: false };
				var s1 = vSec(box, 'Kanál');
				var mk = function (label, max, val, ph, key) {
					var r = el('label', 'myc-row');
					var l = el('span', 'myc-lbl');
					l.textContent = label;
					var i = el('input', 'myc-in');
					i.type = 'text';
					i.maxLength = max;
					i.value = val || '';
					i.placeholder = ph;
					i.addEventListener('input', function () {
						V[key] = i.value;
					});
					r.appendChild(l);
					r.appendChild(i);
					s1.appendChild(r);
				};
				mk('Názov', 40, V.name, 'napr. Snooker Liptov', 'name');
				mk('Popis', 190, V.descr, 'O čom je kanál', 'descr');
				var icw = el('div', 'myc-chips');
				ICONS.forEach(function (ic) {
					var b = el('button', 'myc-chip myc-ic' + (ic === V.icon ? ' on' : ''));
					b.type = 'button';
					b.textContent = ic;
					b.addEventListener('click', function () {
						icw.querySelectorAll('.myc-chip').forEach(function (x) {
							x.classList.remove('on');
						});
						b.classList.add('on');
						V.icon = ic;
					});
					icw.appendChild(b);
				});
				var il = el('span', 'myc-lbl', 'Ikona');
				s1.appendChild(il);
				s1.appendChild(icw);
				var s2 = vSec(box, 'Vlastnosti (ukazujú sa v info o kanáli)');
				var chip2 = function (opts, cur, fn) {
					var w = el('div', 'myc-chips');
					opts.forEach(function (o) {
						var b = el('button', 'myc-chip' + (o[0] === cur ? ' on' : ''));
						b.type = 'button';
						b.textContent = o[1];
						b.addEventListener('click', function () {
							w.querySelectorAll('.myc-chip').forEach(function (x) {
								x.classList.remove('on');
							});
							b.classList.add('on');
							fn(o[0]);
						});
						w.appendChild(b);
					});
					return w;
				};
				s2.appendChild(el('span', 'myc-lbl', 'Kto ho vidí'));
				s2.appendChild(chip2([['public', '🌐 Verejný: vidí každý prihlásený, pridať sa môže ktokoľvek'], ['private', '🔒 Súkromný: len členovia, vstup cez pozvánku']], V.vis, function (v) {
					V.vis = v;
				}));
				var cbx = function (parent, label, val, fn) {
					var l = el('label', 'myc-cb');
					var i = el('input');
					i.type = 'checkbox';
					i.checked = !!val;
					i.addEventListener('change', function () {
						fn(i.checked);
					});
					l.appendChild(i);
					l.appendChild(document.createTextNode(' ' + label));
					parent.appendChild(l);
					return i;
				};
				cbx(s2, '✋ Vstup so schválením: kto sa chce pridať (aj cez pozvánku), pošle žiadosť a ty alebo moderátor ju prijmete', V.approve, function (v) {
					V.approve = v;
				});
				cbx(s2, '📢 Len na čítanie: píše len zakladateľ a moderátori (oznamy)', V.ro, function (v) {
					V.ro = v;
				});
				var keepW = el('div');
				cbx(s2, '⏳ Tajná komunikácia: správy sa zo servera mažú po čase', V.secret, function (v) {
					V.secret = v;
					keepW.style.display = v ? '' : 'none';
				});
				keepW.appendChild(chip2(Object.keys(keeps).map(function (k) {
					return [+k, 'po ' + keeps[k]];
				}), +V.keep, function (v) {
					V.keep = v;
				}));
				keepW.style.display = V.secret ? '' : 'none';
				s2.appendChild(keepW);
				var e2 = cbx(s2, '🔐 Šifrovaná komunikácia: správy šifruje prehliadač, prečítajú ich len členovia', V.e2ee, function (v) {
					V.e2ee = v;
				});
				e2.disabled = !E2E.ok;
				s2.appendChild(el('small', 'myc-hint', 'Bez tajnej komunikácie sa správy v kanáli nemažú. Všetky správy sú na serveri uložené zašifrované.'));
				var bar = el('div', 'myc-setbar myc-sticky');
				var save = vBtn(bar, info ? 'Uložiť' : 'Založiť kanál', '', function () {
					save.disabled = true;
					var body2 = { name: V.name, descr: V.descr, icon: V.icon, vis: V.vis, ro: V.ro ? 1 : 0, secret: V.secret ? 1 : 0, keep: V.keep, e2ee: V.e2ee ? 1 : 0, approve: V.approve ? 1 : 0 };
					if (V.e2ee) {
						E2E.ensure();
					}
					api(info ? 'channels/' + info.id : 'channels', { method: 'POST', body: body2 }).then(function (r) {
						toast(info ? 'Kanál je uložený.' : 'Kanál ' + r.name + ' je založený.');
						if (info) {
							openInfo(info.id);
						} else {
							goRoom(r.id);
						}
					}, function (e) {
						toast(e.message);
						save.disabled = false;
					});
				});
				vBtn(bar, 'Zrušiť', 'myc-btn2', function () {
					info ? openInfo(info.id) : closeSettings();
				});
				box.appendChild(bar);
			};
			if (info) {
				go(info.keeps);
			} else {
				api('channels').then(function (d) {
					go(d.keeps);
				}, function (e) {
					box.innerHTML = '';
					box.appendChild(el('div', 'myc-empty', e.message));
				});
			}
		});
	};

	// info o kanáli alebo rozhovore: vlastnosti, členovia, pozvánka, správa kanála
	// hlasové podmiestnosti v info: zoznam s kto je v hovore, Pripojiť; správca (zakladateľ) pridá, premenuje, zmaže, nastaví limit
	var voiceSec = function (box, r) {
		if (!r || !S.me || S.me.guest || !C.lkJs) {
			return;
		}
		var sec = vSec(box, 'Hlasové podmiestnosti');
		var list = (r.voices || []).map(function (v) {
			return { k: v.k, n: v.n, max: v.max || 0, q: v.q || '' };
		});
		var wrap = el('div', 'myc-vlist');
		sec.appendChild(wrap);
		// kvalita hovoru pre celú miestnosť alebo kanál
		var CQ = [['low', '📉 Nízka (šetrí dáta)'], ['normal', '⚖️ Normálna'], ['high', '💎 Lepšia (originál)']];
		var cq = r.callq || 'normal';
		var cqW = el('div', 'myc-cq');
		cqW.appendChild(el('span', 'myc-lbl', 'Predvolená kvalita hovoru'));
		if (r.vEdit) {
			var cqC = el('div', 'myc-chips');
			CQ.forEach(function (o) {
				var b = el('button', 'myc-chip' + (o[0] === cq ? ' on' : ''), o[1]);
				b.type = 'button';
				b.addEventListener('click', function () {
					cq = o[0];
					cqC.querySelectorAll('.myc-chip').forEach(function (x) {
						x.classList.toggle('on', x === b);
					});
				});
				cqC.appendChild(b);
			});
			cqW.appendChild(cqC);
			cqW.appendChild(el('small', 'myc-hint', 'Nízka: hlas ako telefón, video 360p a 15 FPS, najmenej dát (mobilné dáta). Normálna: video 540p. Lepšia: hlas v štúdiovej kvalite a video 1080p, potrebuje rýchly internet. Platí pre kameru a mikrofón po ďalšom pripojení do hovoru; kvalitu zdieľania obrazovky si volí každý sám. Každá podmiestnosť nižšie môže mať vlastnú kvalitu (inak platí táto). Ulož tlačidlom Uložiť hlas.'));
		} else {
			cqW.appendChild(el('small', 'myc-hint', CQ.filter(function (o) {
				return o[0] === cq;
			})[0][1]));
		}
		sec.insertBefore(cqW, wrap);
		var draw = function () {
			wrap.innerHTML = '';
			list.forEach(function (v, i) {
				var row = el('div', 'myc-vrow');
				var vp = (S.voice && S.voice[r.id] && S.voice[r.id][v.k]) || [];
				if (r.vEdit) {
					var nm = el('input');
					nm.value = v.n;
					nm.maxLength = 30;
					nm.addEventListener('input', function () {
						v.n = nm.value;
					});
					row.appendChild(el('span', '', '🔊'));
					row.appendChild(nm);
					if (r.kind !== 'dm') {
						var mx = el('input');
						mx.type = 'number';
						mx.min = 0;
						mx.max = 50;
						mx.value = v.max || '';
						mx.placeholder = 'limit';
						mx.title = 'Najviac ľudí (prázdne = podľa nastavení chatu)';
						mx.className = 'mx';
						mx.addEventListener('input', function () {
							v.max = +mx.value || 0;
						});
						row.appendChild(mx);
					}
					// 1.0.14: kvalita tejto podmiestnosti
					var qs = el('select', 'myc-vq');
					qs.title = 'Kvalita hovoru v tejto podmiestnosti';
					[['', 'Kvalita: podľa miestnosti'], ['low', '📉 Nízka'], ['normal', '⚖️ Normálna'], ['high', '💎 Lepšia']].forEach(function (o) {
						var op = el('option', '', o[1]);
						op.value = o[0];
						qs.appendChild(op);
					});
					qs.value = v.q || '';
					qs.addEventListener('change', function () {
						v.q = qs.value;
					});
					row.appendChild(qs);
					if (list.length > 1) {
						var del = el('button', 'myc-mini', '✕');
						del.type = 'button';
						del.title = 'Zmazať podmiestnosť';
						del.addEventListener('click', function () {
							list.splice(i, 1);
							draw();
						});
						row.appendChild(del);
					}
				} else {
					var t0 = el('b');
					t0.textContent = '🔊 ' + v.n + (v.q ? ' · ' + { low: '📉 nízka', normal: '⚖️ normálna', high: '💎 lepšia' }[v.q] : '');
					row.appendChild(t0);
				}
				var info = el('small');
				info.textContent = vp.length ? vp.length + ' v hovore · ' + vp.map(function (x) {
					return x.name;
				}).join(', ') : 'nikto v hovore';
				row.appendChild(info);
				var jn = el('button', 'myc-mini', Call.room && Call.rid === r.id && Call.vk === v.k ? 'Si tu' : 'Pripojiť');
				jn.type = 'button';
				jn.addEventListener('click', function () {
					closeSettings();
					if (S.room !== r.id) {
						openRoom(r.id);
					}
					Call.join(r.id, v.k);
				});
				row.appendChild(jn);
				wrap.appendChild(row);
			});
		};
		draw();
		if (r.vEdit) {
			var bar = el('div', 'myc-vbar');
			var add = el('button', 'myc-btn myc-btn2', '+ Pridať podmiestnosť');
			add.type = 'button';
			add.addEventListener('click', function () {
				if (list.length >= 8) {
					toast('Najviac 8 hlasových podmiestností.');
					return;
				}
				list.push({ k: '', n: 'Hlas ' + (list.length + 1), max: 0, q: '' });
				draw();
			});
			var save = el('button', 'myc-btn', 'Uložiť hlas');
			save.type = 'button';
			save.addEventListener('click', function () {
				api('rooms/' + r.id + '/voices', { method: 'POST', body: { voices: list, q: cq } }).then(function (d) {
					r.voices = d.voices;
					r.callq = d.callq || cq;
					list = d.voices.map(function (v) {
						return { k: v.k, n: v.n, max: v.max || 0, q: v.q || '' };
					});
					draw();
					renderRooms();
					toast('Hlasové podmiestnosti sú uložené.');
				}, function (e) {
					toast(e.message);
				});
			});
			bar.appendChild(add);
			bar.appendChild(save);
			sec.appendChild(bar);
			sec.appendChild(el('small', 'myc-hint', r.kind === 'room' ? 'Bežné miestnosti nastavuje správca webu.' : 'Podmiestnosti kanála nastavuje jeho zakladateľ.'));
		}
	};
	// info bežnej miestnosti (nie kanála): popis, vlastnosti, hlas
	var slowText = function (sec) {
		return sec >= 60 ? (sec / 60) + ' min' : sec + ' s';
	};
	// 1.0.15: náhľady odkazov v šifrovanej miestnosti (správca pri miestnosti, zakladateľ pri kanáli)
	var e2pvSec = function (box, rid) {
		var r = roomById(rid);
		if (!r || !r.e2ee) {
			return;
		}
		var sc = vSec(box, '🔗 Náhľady odkazov');
		sc.appendChild(el('p', 'myc-hint', 'Správy sú šifrované a server ich neprečíta. Ak náhľady zapneš, prehliadač pošle serveru len adresu odkazu (nie text správy), server stránku stiahne a ukáže nadpis a obrázok. Server tak uvidí, aké odkazy sa tu posielajú.'));
		var w = el('div', 'myc-chips');
		[[0, 'Vypnuté'], [1, 'Zapnuté']].forEach(function (o) {
			var c = el('button', 'myc-chip' + ((r.e2pv ? 1 : 0) === o[0] ? ' on' : ''), o[1]);
			c.type = 'button';
			c.addEventListener('click', function () {
				api('rooms/' + rid + '/e2pv', { method: 'POST', body: { on: o[0] } }).then(function (d) {
					r.e2pv = !!d.on;
					w.querySelectorAll('.myc-chip').forEach(function (z) {
						z.classList.toggle('on', z === c);
					});
					toast(d.on ? 'Náhľady odkazov sú zapnuté (od ďalšieho otvorenia miestnosti).' : 'Náhľady odkazov sú vypnuté.');
				}, function (e) {
					toast(e.message);
				});
			});
			w.appendChild(c);
		});
		sc.appendChild(w);
	};
	// nastavenie pomalého režimu (správca pri miestnosti, zakladateľ pri kanáli)
	var slowSec = function (box, rid, cur) {
		var sc = vSec(box, '🐢 Pomalý režim');
		sc.appendChild(el('p', 'myc-hint', 'Každý môže poslať najviac jednu správu za zvolený čas. Upokojí vyhrotené debaty a spam. Na správcu webu' + ((roomById(rid) || {}).kind === 'room' ? '' : ', zakladateľa a moderátorov') + ' neplatí.'));
		var w = el('div', 'myc-chips');
		[0, 5, 10, 30, 60, 300].forEach(function (v) {
			var c = el('button', 'myc-chip' + ((cur || 0) === v ? ' on' : ''));
			c.type = 'button';
			c.textContent = v ? slowText(v) : 'Vypnutý';
			c.addEventListener('click', function () {
				api('rooms/' + rid + '/slow', { method: 'POST', body: { sec: v } }).then(function () {
					w.querySelectorAll('.myc-chip').forEach(function (z) {
						z.classList.remove('on');
					});
					c.classList.add('on');
					var r = roomById(rid);
					if (r) {
						r.slow = v;
					}
					toast(v ? 'Pomalý režim: jedna správa za ' + slowText(v) + '.' : 'Pomalý režim je vypnutý.');
				}, function (e) {
					toast(e.message);
				});
			});
			w.appendChild(c);
		});
		sc.appendChild(w);
	};
	// Len text (0.94.0): čo sa smie posielať
	var txoSec = function (box, rid, cur) {
		var sc = vSec(box, '📝 Čo sa smie posielať');
		sc.appendChild(el('p', 'myc-hint', 'Obmedzí prílohy (obrázky, videá, súbory), GIF-y a nálepky, prípadne aj odkazy. Na správcu webu' + ((roomById(rid) || {}).kind === 'room' ? '' : ', zakladateľa a moderátorov') + ' neplatí.'));
		var w = el('div', 'myc-chips');
		[[0, 'Všetko'], [1, 'Bez príloh a GIF-ov'], [2, 'Len písaný text']].forEach(function (o) {
			var c = el('button', 'myc-chip' + ((cur || 0) === o[0] ? ' on' : ''));
			c.type = 'button';
			c.textContent = o[1];
			c.addEventListener('click', function () {
				api('rooms/' + rid + '/textonly', { method: 'POST', body: { lvl: o[0] } }).then(function () {
					w.querySelectorAll('.myc-chip').forEach(function (z) {
						z.classList.remove('on');
					});
					c.classList.add('on');
					var r = roomById(rid);
					if (r) {
						r.txo = o[0];
					}
					toast(o[0] === 2 ? '📝 Len písaný text (bez odkazov, príloh a GIF-ov).' : o[0] === 1 ? '📝 Bez príloh, GIF-ov a nálepiek.' : 'Posielať sa dá všetko.');
				}, function (e) {
					toast(e.message);
				});
			});
			w.appendChild(c);
		});
		sc.appendChild(w);
	};
	// Téma dňa (0.80.0): správca vidí plán, zapne/vypne, zvolí článok na zajtra alebo zverejní hneď
	var topicSec = function (box) {
		var sc = vSec(box, '🗞️ Včerajšia téma (správca)');
		var inner = el('div');
		sc.appendChild(inner);
		var draw = function (d) {
			inner.innerHTML = '';
			inner.appendChild(el('p', 'myc-hint', 'Každé ráno o 7:30 sa sem pošle jeden článok z hedlajner.sk a pripne sa. Bez voľby sa vyberie článok zverejnený včera (prednostne s obrázkom), ktorý ešte nebol témou; ak včera nevyšiel žiadny, najnovší nepoužitý.'));
			var w = el('div', 'myc-chips');
			[[1, 'Zapnutá'], [0, 'Vypnutá']].forEach(function (o) {
				var c = el('button', 'myc-chip' + ((d.on ? 1 : 0) === o[0] ? ' on' : ''));
				c.type = 'button';
				c.textContent = o[1];
				c.addEventListener('click', function () {
					api('topic', { method: 'POST', body: { on: o[0] } }).then(draw, function (e) {
						toast(e.message);
					});
				});
				w.appendChild(c);
			});
			inner.appendChild(w);
			var st = el('p', 'myc-hint');
			st.textContent = (d.on ? 'Ďalšia téma: ' + d.at + '. ' : '') + (d.last ? 'Posledná: „' + d.last.title + '“ (' + d.last.t + ').' : 'Zatiaľ žiadna téma.');
			inner.appendChild(st);
			var ul = el('ul', 'myc-topics');
			(d.recent || []).forEach(function (a) {
				var li = el('li');
				var tt = el('div', 't');
				var b = el('b');
				b.textContent = a.title;
				tt.appendChild(b);
				var sm = el('small');
				sm.textContent = a.date + (a.used ? ' · už bol témou' : '') + (d.next === a.id ? ' · ✅ zvolený na zajtra' : !d.next && d.auto === a.id ? ' · vyberie sa automaticky' : '');
				tt.appendChild(sm);
				li.appendChild(tt);
				var nx = el('button', 'myc-btn myc-btn2', d.next === a.id ? 'Zrušiť voľbu' : 'Zajtra');
				nx.type = 'button';
				nx.addEventListener('click', function () {
					api('topic', { method: 'POST', body: { next: d.next === a.id ? 0 : a.id } }).then(draw, function (e) {
						toast(e.message);
					});
				});
				var nw = el('button', 'myc-btn', 'Teraz');
				nw.type = 'button';
				nw.title = 'Zverejniť ako včerajšiu tému hneď';
				nw.addEventListener('click', function () {
					nw.disabled = true;
					api('topic', { method: 'POST', body: { now: a.id } }).then(function (d2) {
						toast('Včerajšia téma je zverejnená a pripnutá.');
						draw(d2);
					}, function (e) {
						nw.disabled = false;
						toast(e.message);
					});
				});
				li.appendChild(nx);
				li.appendChild(nw);
				ul.appendChild(li);
			});
			if (!(d.recent || []).length) {
				inner.appendChild(el('p', 'myc-hint', 'Za posledných 7 dní nie je zverejnený žiadny článok.'));
			}
			inner.appendChild(ul);
		};
		inner.appendChild(el('div', 'myc-empty', 'Načítavam…'));
		api('topic').then(draw, function (e) {
			inner.innerHTML = '';
			inner.appendChild(el('p', 'myc-hint', e.message));
		});
	};
	// 1.0.45: nastavenia miestnosti od doplnkov pre správcu (napr. asistent v tejto miestnosti – My Hermes)
	var xoptSec = function (box, id) {
		var holder = el('div');
		box.appendChild(holder);
		var draw = function (d) {
			holder.innerHTML = '';
			if (!d || !d.opts || !d.opts.length) {
				return;
			}
			var sx = vSec(holder, '🤖 Asistent (správca)');
			var st = {};
			d.opts.forEach(function (o) {
				st[o.key] = !!o.on;
			});
			d.opts.forEach(function (o) {
				if (o.type === 'text') { // 1.0.46: textové nastavenie (pokyny, text privítania)
					if (o.needs && !st[o.needs]) {
						return;
					}
					sx.appendChild(el('span', 'myc-lbl', o.label));
					var ta = el('textarea', 'myc-in');
					ta.rows = o.rows || 4;
					ta.value = o.value || '';
					ta.placeholder = o.ph || '';
					ta.maxLength = 2000;
					sx.appendChild(ta);
					if (o.desc) {
						sx.appendChild(el('small', 'myc-hint', o.desc));
					}
					var sb = el('button', 'myc-btn myc-btn2', 'Uložiť');
					sb.type = 'button';
					sb.addEventListener('click', function () {
						sb.disabled = true;
						api('channels/' + id + '/xopts', { method: 'POST', body: { key: o.key, value: ta.value } }).then(function (d2) {
							draw(d2);
							toast('Uložené.');
						}, function (e) {
							sb.disabled = false;
							toast(e.message);
						});
					});
					sx.appendChild(sb);
					return;
				}
				var lb = el('label', 'myc-chk');
				var cb = el('input');
				cb.type = 'checkbox';
				cb.checked = !!o.on;
				cb.disabled = !!(o.needs && !st[o.needs]);
				lb.appendChild(cb);
				lb.appendChild(document.createTextNode(' ' + o.label));
				sx.appendChild(lb);
				if (o.desc) {
					sx.appendChild(el('small', 'myc-hint', o.desc));
				}
				cb.addEventListener('change', function () {
					cb.disabled = true;
					api('channels/' + id + '/xopts', { method: 'POST', body: { key: o.key, on: cb.checked ? 1 : 0 } }).then(function (d2) {
						draw(d2);
						toast('Uložené.');
					}, function (e) {
						cb.disabled = false;
						cb.checked = !cb.checked;
						toast(e.message);
					});
				});
			});
		};
		api('channels/' + id + '/xopts').then(draw, function () {});
	};
	var openRoomInfo = function (id) {
		var r = roomById(id);
		openView('Info', function (box) {
			box.innerHTML = '';
			headTitle.textContent = 'Info o miestnosti';
			var hd = el('div', 'myc-prof');
			var ic = el('i', 'myc-bigic');
			ic.textContent = slugIcon(r);
			hd.appendChild(ic);
			var nm = el('div');
			var b0 = el('b');
			b0.textContent = r.name;
			nm.appendChild(b0);
			var sm0 = el('small');
			sm0.textContent = (r.descr || '') + (GRP[r.grp] ? ' · ' + GRP[r.grp] : '');
			nm.appendChild(sm0);
			hd.appendChild(nm);
			box.appendChild(hd);
			var s1 = vSec(box, 'Vlastnosti');
			var ul = el('ul', 'myc-props');
			[[r.e2ee ? '🔐' : '🔒', r.e2ee ? 'Šifrovaná miestnosť' : 'Uložené zašifrované na serveri', r.e2ee ? 'Správy šifruje prehliadač, server ani správca ich neprečíta.' : 'Server ich vie otvoriť (kvôli kontrole a nahláseniu).'], [r.keep ? '⏳' : '💾', r.keep ? 'Správy sa mažú po ' + keepText(r.keep) : 'Správy sa nemažú', r.keep ? '' : 'Mazanie svojich správ si zapneš tlačidlom ⏳ pri písaní.']].forEach(function (x) {
				var li = el('li');
				li.appendChild(el('span', '', x[0]));
				var tt = el('div');
				var bb = el('b');
				bb.textContent = x[1];
				tt.appendChild(bb);
				if (x[2]) {
					var ss = el('small');
					ss.textContent = x[2];
					tt.appendChild(ss);
				}
				li.appendChild(tt);
				ul.appendChild(li);
			});
			if (r.slow) {
				var sli = el('li');
				sli.appendChild(el('span', '', '🐢'));
				var stt = el('div');
				var sbb = el('b');
				sbb.textContent = 'Pomalý režim: jedna správa za ' + slowText(r.slow);
				stt.appendChild(sbb);
				sli.appendChild(stt);
				ul.appendChild(sli);
			}
			s1.appendChild(ul);
			voiceSec(box, r);
			// 1.0.47: pozvánka do miestnosti (odkaz chat.hedlajner.sk/m/slug)
			if (r.slug && C.appUrl && !r.secret) {
				var rLink = C.appUrl + 'm/' + r.slug;
				var rs = vSec(box, 'Pozvať do miestnosti');
				var rin = el('input', 'myc-in');
				rin.readOnly = true;
				rin.value = rLink;
				rs.appendChild(rin);
				var rb = el('div', 'myc-up');
				vBtn(rb, 'Kopírovať odkaz', 'myc-btn2', function () {
					copyText(rLink);
				});
				var rText = 'Pozývam ťa do miestnosti ' + r.name + ' na chate Hedlajner: ' + rLink;
				if (navigator.share) {
					vBtn(rb, 'Zdieľať…', 'myc-btn2', function () {
						navigator.share({ title: 'Miestnosť ' + r.name, text: 'Pozývam ťa do miestnosti ' + r.name + ' na chate Hedlajner', url: rLink }).catch(function () {});
					});
				}
				var rm = el('a', 'myc-btn myc-btn2', 'Poslať e-mailom');
				rm.href = 'mailto:?subject=' + encodeURIComponent('Pozvánka do miestnosti ' + r.name) + '&body=' + encodeURIComponent(rText);
				rb.appendChild(rm);
				var rsms = el('a', 'myc-btn myc-btn2', 'Poslať SMS');
				rsms.href = 'sms:?&body=' + encodeURIComponent(rText);
				rb.appendChild(rsms);
				rs.appendChild(rb);
				if (r.voices && r.voices.length) {
					// 1.0.48: odkaz rovno do hlasového kanála (prvý hlas miestnosti)
					var vLink = rLink + '?hlas';
					var vin = el('input', 'myc-in');
					vin.readOnly = true;
					vin.value = vLink;
					rs.appendChild(el('small', 'myc-hint', '🎙️ Rovno do hlasu (' + r.voices[0].n + '):'));
					rs.appendChild(vin);
					var vb = el('div', 'myc-up');
					vBtn(vb, 'Kopírovať odkaz do hlasu', 'myc-btn2', function () {
						copyText(vLink);
					});
					rs.appendChild(vb);
				}
				rs.appendChild(el('small', 'myc-hint', 'Kto klikne na odkaz, otvorí sa mu chat rovno v tejto miestnosti. Kto nemá účet, prihlási sa alebo zaregistruje a vráti sa sem.'));
			}
			if (r.rules && r.rules.length) {
				var sr = vSec(box, '📜 Pravidlá miestnosti');
				var rol0 = el('ol', 'myc-rules-ol');
				r.rules.forEach(function (x) {
					var li = el('li');
					li.textContent = x;
					rol0.appendChild(li);
				});
				sr.appendChild(rol0);
			}
			if (S.me && S.me.admin && r.slug === 'tema-dna') {
				topicSec(box);
			}
			if (S.me && S.me.admin) {
				xoptSec(box, id);
				slowSec(box, id, r.slow || 0);
				txoSec(box, id, r.txo || 0);
				e2pvSec(box, id);
				// pravidlá miestnosti mení správca (0.79.0)
				var se = vSec(box, '✏️ Upraviť pravidlá (správca)');
				se.appendChild(el('span', 'myc-lbl', 'Jedno pravidlo na riadok (najviac 20)'));
				var rta0 = el('textarea', 'myc-in');
				rta0.rows = 6;
				rta0.value = (r.rules || []).join('\n');
				rta0.placeholder = 'Správaj sa slušne.\nŽiadna reklama ani spam.\nPíš k téme miestnosti.';
				se.appendChild(rta0);
				var rlb0 = el('label', 'myc-chk');
				var rcb0 = el('input');
				rcb0.type = 'checkbox';
				rcb0.checked = r.rules && r.rules.length ? !!r.rulesOn : true;
				rlb0.appendChild(rcb0);
				rlb0.appendChild(document.createTextNode(' Pred prvou správou ich treba odsúhlasiť (po zmene textu znova)'));
				se.appendChild(rlb0);
				var rB0 = el('button', 'myc-btn', 'Uložiť pravidlá');
				rB0.type = 'button';
				rB0.addEventListener('click', function () {
					rB0.disabled = true;
					api('channels/' + id + '/rules', { method: 'POST', body: { text: rta0.value, on: rcb0.checked ? 1 : 0 } }).then(function (d) {
						var i = S.rooms.indexOf(r);
						if (i >= 0 && d.room) {
							S.rooms[i] = d.room;
						}
						toast('Pravidlá sú uložené.');
						openRoomInfo(id);
					}, function (e) {
						rB0.disabled = false;
						toast(e.message);
					});
				});
				se.appendChild(rB0);
			}
			var bar = el('div', 'myc-setbar');
			vBtn(bar, 'Späť do chatu', 'myc-btn2', closeSettings);
			box.appendChild(bar);
		});
	};
	var openInfo = function (id) {
		var r0 = roomById(id);
		if (r0 && r0.kind === 'room') {
			openRoomInfo(id);
			return;
		}
		openView('Info', function (box) {
			api('channels/' + id).then(function (d) {
				box.innerHTML = '';
				headTitle.textContent = d.kind === 'dm' ? 'Rozhovor' : 'Info o kanáli';
				var hd = el('div', 'myc-prof');
				if (d.kind === 'dm' && d.other) {
					hd.appendChild(avatarEl(d.other, 'myc-av myc-bigav'));
				} else {
					var ic = el('i', 'myc-bigic');
					ic.textContent = d.icon || '#';
					hd.appendChild(ic);
				}
				var nm = el('div');
				var b = el('b');
				b.textContent = d.name;
				nm.appendChild(b);
				var sm = el('small');
				sm.textContent = d.kind === 'dm' ? 'Súkromný rozhovor' : (d.descr || '') + ' · založil ' + d.ownerName + ' ' + d.created;
				nm.appendChild(sm);
				hd.appendChild(nm);
				box.appendChild(hd);
				voiceSec(box, roomById(id));
				if (S.me && S.me.admin && d.kind === 'channel') {
					xoptSec(box, id); // 1.0.45
				}
				// vlastnosti
				var s1 = vSec(box, 'Vlastnosti');
				var props = el('ul', 'myc-props');
				var prop = function (ic, t, x) {
					var li = el('li');
					li.appendChild(el('span', '', ic));
					var tt = el('div');
					var bb = el('b');
					bb.textContent = t;
					tt.appendChild(bb);
					if (x) {
						var ss = el('small');
						ss.textContent = x;
						tt.appendChild(ss);
					}
					li.appendChild(tt);
					props.appendChild(li);
				};
				if (d.kind === 'channel') {
					prop(d.vis === 'private' ? '🔒' : '🌐', d.vis === 'private' ? 'Súkromný kanál' : 'Verejný kanál', d.vis === 'private' ? 'Vidia ho len členovia, vstup cez pozvánku.' : 'Vidí ho každý prihlásený, pridať sa môže ktokoľvek.');
					if (d.approve) {
						prop('✋', 'Vstup so schválením', 'Kto sa chce pridať, pošle žiadosť; prijme ju zakladateľ alebo moderátor.');
					}
					if (d.ro) {
						prop('📢', 'Len na čítanie', 'Píše len zakladateľ a moderátori.');
					}
					if (d.slow) {
						prop('🐢', 'Pomalý režim', 'Jedna správa za ' + slowText(d.slow) + ' (zakladateľ a moderátori bez obmedzenia).');
					}
				}
				prop(d.secret ? '⏳' : '💾', d.secret ? 'Tajná komunikácia' : 'Správy sa nemažú', d.secret ? 'Správy sa zo servera zmažú po ' + keepText(d.keep) + '.' : 'Správy ostávajú, kým ich autor alebo moderátor nezmaže.');
				prop('🔐', d.e2ee ? 'Šifrovaná komunikácia' : 'Uložené zašifrované na serveri', d.e2ee ? 'Správy šifruje prehliadač, prečítajú ich len členovia (server ani správca nie). Nový člen staré správy neprečíta, prečíta ich len prehliadač, v ktorom si bol pri ich odoslaní. Prílohy (📎) tu zatiaľ nie sú podporované.' : 'Server ich vie otvoriť (kvôli kontrole a nahláseniu).');
				s1.appendChild(props);
				// rozhovor: šifrovaná komunikácia (ktokoľvek z dvojice), tajná komunikácia
				if (d.kind === 'dm') {
					var s0 = vSec(box, 'Šifrovaná komunikácia');
					s0.appendChild(el('small', 'myc-hint', 'Správy zašifruje prehliadač a prečíta ich len ten druhý (a ty) v prehliadači, kde ste chat otvorili. Server ani správca ich neprečíta.' + (E2E.ok ? '' : ' Tento prehliadač to nepodporuje.')));
					var w0 = el('div', 'myc-chips');
					[[0, 'Vypnutá'], [1, '🔐 Zapnutá']].forEach(function (o) {
						var c0 = el('button', 'myc-chip' + ((d.e2ee ? 1 : 0) === o[0] ? ' on' : ''));
						c0.type = 'button';
						c0.textContent = o[1];
						c0.disabled = !E2E.ok && o[0] === 1;
						c0.addEventListener('click', function () {
							(o[0] ? E2E.ensure() : Promise.resolve()).then(function () {
								return api('channels/' + d.id, { method: 'POST', body: { e2ee: o[0] } });
							}).then(function () {
								toast(o[0] ? 'Šifrovaná komunikácia je zapnutá.' : 'Šifrovaná komunikácia je vypnutá.');
								poll(true);
								openInfo(id);
							}, function (e) {
								toast(e.message);
							});
						});
						w0.appendChild(c0);
					});
					s0.appendChild(w0);
					var s2 = vSec(box, 'Tajná komunikácia');
					s2.appendChild(el('small', 'myc-hint', 'Zapnúť ju môže ktokoľvek z vás dvoch. Správy sa potom zo servera mažú po zvolenom čase.'));
					var w = el('div', 'myc-chips');
					[[0, 'Vypnutá']].concat(Object.keys(d.keeps).map(function (k) {
						return [+k, 'po ' + d.keeps[k]];
					})).forEach(function (o) {
						var c = el('button', 'myc-chip' + ((d.secret ? d.keep : 0) === o[0] ? ' on' : ''));
						c.type = 'button';
						c.textContent = o[1];
						c.addEventListener('click', function () {
							api('channels/' + d.id, { method: 'POST', body: { secret: o[0] ? 1 : 0, keep: o[0] } }).then(function () {
								toast(o[0] ? 'Tajná komunikácia je zapnutá.' : 'Tajná komunikácia je vypnutá.');
								openInfo(id);
							}, function (e) {
								toast(e.message);
							});
						});
						w.appendChild(c);
					});
					s2.appendChild(w);
				}
				// pozvánka
				if (d.invite) {
					var s3 = vSec(box, 'Pozvánka');
					var inv = el('input', 'myc-in');
					inv.readOnly = true;
					inv.value = d.invite;
					s3.appendChild(inv);
					var ib = el('div', 'myc-up');
					vBtn(ib, 'Kopírovať odkaz', 'myc-btn2', function () {
						copyText(d.invite);
					});
					// pozvánku pošle človek sám: e-mailom, SMS alebo cez aplikáciu (web nič neposiela a čísla neukladá)
					var invText = 'Pozývam ťa do kanála ' + d.name + ' na chate Hedlajner: ' + d.invite;
					if (navigator.share) {
						vBtn(ib, 'Zdieľať…', 'myc-btn2', function () {
							navigator.share({ title: 'Kanál ' + d.name, text: 'Pozývam ťa do kanála ' + d.name + ' na chate Hedlajner', url: d.invite }).catch(function () {});
						});
					}
					var mail = el('a', 'myc-btn myc-btn2', 'Poslať e-mailom');
					mail.href = 'mailto:?subject=' + encodeURIComponent('Pozvánka do kanála ' + d.name) + '&body=' + encodeURIComponent(invText);
					ib.appendChild(mail);
					var sms = el('a', 'myc-btn myc-btn2', 'Poslať SMS');
					sms.href = 'sms:?&body=' + encodeURIComponent(invText);
					sms.title = 'Otvorí SMS v telefóne s pripraveným textom';
					ib.appendChild(sms);
					if (d.canManage) {
						vBtn(ib, 'Nový odkaz (starý prestane platiť)', 'myc-btn2', function () {
							api('channels/' + d.id, { method: 'POST', body: { newcode: 1 } }).then(function () {
								openInfo(id);
							}, function (e) {
								toast(e.message);
							});
						});
					}
					s3.appendChild(ib);
				}
				// žiadosti o vstup (zakladateľ a moderátori)
				if (d.canMod && d.joinreq && (d.joinreq.length || d.approve)) {
					var sj = vSec(box, '✋ Žiadosti o vstup (' + d.joinreq.length + ')');
					if (!d.joinreq.length) {
						sj.appendChild(el('p', 'myc-hint', 'Žiadne čakajúce žiadosti.'));
					}
					d.joinreq.forEach(function (q) {
						var jr = el('div', 'myc-mem');
						jr.appendChild(avatarEl({ name: q.name, av: q.av, st: '' }, 'myc-av'));
						var jt = el('span', 'myc-click');
						jt.textContent = q.name;
						jt.addEventListener('click', function () {
							openProfile(q.id);
						});
						jr.appendChild(jt);
						jr.appendChild(el('em', '', q.t));
						[['accept', '✅ Prijať', 'myc-mini'], ['decline', 'Odmietnuť', 'myc-mini']].forEach(function (o) {
							var jb = el('button', o[2], o[1]);
							jb.type = 'button';
							jb.addEventListener('click', function () {
								jb.disabled = true;
								api('channels/' + d.id + '/joinreq', { method: 'POST', body: { user: q.id, do: o[0] } }).then(function () {
									toast(o[0] === 'accept' ? q.name + ' je teraz členom kanála.' : 'Žiadosť od ' + q.name + ' je odmietnutá.');
									openInfo(id);
								}, function (e) {
									jb.disabled = false;
									toast(e.message);
								});
							});
							jr.appendChild(jb);
						});
						sj.appendChild(jr);
					});
				}
				// členovia
				var s4 = vSec(box, 'Členovia (' + d.count + ')');
				var RL = { owner: 'zakladateľ', mod: 'moderátor', member: '' };
				d.members.forEach(function (m) {
					var r = el('div', 'myc-mem');
					var a = avatarEl({ name: m.name, av: m.av, st: m.on ? m.st : '' }, 'myc-av');
					r.appendChild(a);
					var t = el('span');
					t.textContent = m.name + (m.on ? ' · online' : '');
					r.appendChild(t);
					if (RL[m.role]) {
						r.appendChild(el('em', '', RL[m.role]));
					}
					if (S.me && m.id !== S.me.id) {
						t.classList.add('myc-click');
						t.addEventListener('click', function () {
							openProfile(m.id);
						});
						if (d.kind === 'channel' && m.role !== 'owner') {
							if (d.canManage) {
								var rb = el('button', 'myc-mini', m.role === 'mod' ? 'zrušiť moderátora' : 'moderátor');
								rb.type = 'button';
								rb.addEventListener('click', function () {
									api('channels/' + d.id + '/role', { method: 'POST', body: { user: m.id, role: m.role === 'mod' ? 'member' : 'mod' } }).then(function () {
										openInfo(id);
									}, function (e) {
										toast(e.message);
									});
								});
								r.appendChild(rb);
							}
							if (d.canManage || (d.canMod && m.role === 'member')) {
								var kb = el('button', 'myc-mini', 'vyhodiť');
								kb.type = 'button';
								kb.addEventListener('click', function () {
									if (kb.dataset.sure) {
										api('channels/' + d.id + '/kick', { method: 'POST', body: { user: m.id } }).then(function () {
											openInfo(id);
										}, function (e) {
											toast(e.message);
										});
									} else {
										kb.dataset.sure = '1';
										kb.textContent = 'naozaj vyhodiť?';
									}
								});
								r.appendChild(kb);
							}
							// dočasné umlčanie (písanie v kanáli)
							if (d.canManage || (d.canMod && m.role === 'member')) {
								var tb = el('button', 'myc-mini' + (m.to ? ' on' : ''), m.to ? '🔇 umlčaný ' + (m.to >= 3600 ? Math.ceil(m.to / 3600) + ' h' : Math.max(1, Math.ceil(m.to / 60)) + ' min') + ' · zrušiť' : 'umlčať');
								tb.type = 'button';
								tb.title = m.to ? 'Zrušiť umlčanie' : 'Dočasne zakázať písanie v kanáli (klikaním vyberieš 10 min, 1 h, 1 deň)';
								var steps = [10, 60, 1440];
								var pick = 0;
								tb.addEventListener('click', function () {
									if (m.to) {
										api('channels/' + d.id + '/timeout', { method: 'POST', body: { user: m.id, min: 0 } }).then(function () {
											openInfo(id);
										}, function (e) {
											toast(e.message);
										});
										return;
									}
									// klik = 10 min, ďalší klik do 2 s zmení na 1 h, potom 1 deň; odošle sa po 2 s
									pick = tb.dataset.armed ? (pick + 1) % steps.length : 0;
									tb.dataset.armed = '1';
									tb.textContent = 'umlčať na ' + (steps[pick] === 10 ? '10 min' : steps[pick] === 60 ? '1 h' : '1 deň') + '… (klik zmení)';
									clearTimeout(tb._t);
									tb._t = setTimeout(function () {
										api('channels/' + d.id + '/timeout', { method: 'POST', body: { user: m.id, min: steps[pick] } }).then(function () {
											toast(m.name + ' je umlčaný.');
											openInfo(id);
										}, function (e) {
											toast(e.message);
										});
									}, 2000);
								});
								tb.addEventListener('dblclick', function (e) {
									e.preventDefault();
								});
								r.appendChild(tb);
							}
						}
					}
					s4.appendChild(r);
				});
				// pravidlá kanála: vidia všetci, mení zakladateľ
				if (d.kind === 'channel' && ((d.rules && d.rules.length) || d.canManage)) {
					var s7 = vSec(box, '📜 Pravidlá kanála');
					if (d.rules && d.rules.length) {
						var rol = el('ol', 'myc-rules-ol');
						d.rules.forEach(function (x) {
							rol.appendChild(el('li', '', x));
						});
						s7.appendChild(rol);
					}
					if (d.canManage) {
						s7.appendChild(el('span', 'myc-lbl', 'Jedno pravidlo na riadok (najviac 20)'));
						var rta = el('textarea', 'myc-in');
						rta.rows = 5;
						rta.value = (d.rules || []).join('\n');
						rta.placeholder = 'Správaj sa slušne.\nŽiadna reklama ani spam.\nPíš k téme kanála.';
						s7.appendChild(rta);
						var rlb = el('label', 'myc-chk');
						var rcb = el('input');
						rcb.type = 'checkbox';
						rcb.checked = !!d.rulesOn;
						rlb.appendChild(rcb);
						rlb.appendChild(document.createTextNode(' Člen musí pravidlá pred písaním odsúhlasiť (po zmene textu znova)'));
						s7.appendChild(rlb);
						var rB = el('button', 'myc-btn', 'Uložiť pravidlá');
						rB.type = 'button';
						rB.addEventListener('click', function () {
							rB.disabled = true;
							api('channels/' + d.id + '/rules', { method: 'POST', body: { text: rta.value, on: rcb.checked ? 1 : 0 } }).then(function () {
								toast('Pravidlá sú uložené.');
								openInfo(id);
							}, function (e) {
								rB.disabled = false;
								toast(e.message);
							});
						});
						s7.appendChild(rB);
					}
				}
				if (d.canManage) {
					slowSec(box, d.id, d.slow || 0);
					txoSec(box, d.id, (roomById(d.id) || {}).txo || 0);
					if ((roomById(d.id) || {}).vEdit) { // zakladateľ alebo správca webu
						e2pvSec(box, d.id);
					}
				}
				// AutoMod a záznam akcií (zakladateľ a moderátori)
				if (d.automod) {
					var am = d.automod;
					var s5 = vSec(box, '🛡️ AutoMod');
					s5.appendChild(el('p', 'myc-hint', 'Automaticky zastaví správy členov, ktoré porušia pravidlá. Na zakladateľa, moderátorov a správcu webu neplatí.'));
					var amRows = [['on', 'AutoMod zapnutý'], ['flood', 'Záplava: 5 správ za 10 sekúnd alebo tá istá správa 3-krát'], ['mentions', 'Hromadné @spomínanie: 5 a viac naraz'], ['newlinks', 'Odkazy len od členov, ktorí sú v kanáli aspoň 24 hodín']];
					var amIn = {};
					amRows.forEach(function (o) {
						var lb = el('label', 'myc-chk');
						var cb = el('input');
						cb.type = 'checkbox';
						cb.checked = !!+am[o[0]];
						cb.disabled = !d.canManage;
						amIn[o[0]] = cb;
						lb.appendChild(cb);
						lb.appendChild(document.createTextNode(' ' + o[1]));
						s5.appendChild(lb);
					});
					s5.appendChild(el('span', 'myc-lbl', 'Zakázané slová (oddeľ čiarkou)'));
					var wd = el('input', 'myc-in');
					wd.type = 'text';
					wd.value = am.words || '';
					wd.placeholder = 'napr. kasíno, kryptomena, výhra';
					wd.disabled = !d.canManage;
					s5.appendChild(wd);
					s5.appendChild(el('span', 'myc-lbl', 'Pri porušení dočasne umlčať'));
					var tsel = el('select', 'myc-in');
					[[0, 'Neumlčať, len zastaviť správu'], [5, 'na 5 minút'], [60, 'na 1 hodinu'], [1440, 'na 1 deň']].forEach(function (o) {
						var op = el('option');
						op.value = o[0];
						op.textContent = o[1];
						op.selected = +am.timeout === o[0];
						tsel.appendChild(op);
					});
					tsel.disabled = !d.canManage;
					s5.appendChild(tsel);
					if (d.canManage) {
						var amB = el('button', 'myc-btn', 'Uložiť AutoMod');
						amB.type = 'button';
						amB.addEventListener('click', function () {
							var body0 = { words: wd.value, timeout: +tsel.value };
							Object.keys(amIn).forEach(function (k) {
								body0[k] = amIn[k].checked ? 1 : 0;
							});
							amB.disabled = true;
							api('channels/' + d.id + '/automod', { method: 'POST', body: body0 }).then(function () {
								toast('AutoMod je uložený.');
								openInfo(id);
							}, function (e) {
								amB.disabled = false;
								toast(e.message);
							});
						});
						s5.appendChild(amB);
					} else {
						s5.appendChild(el('small', 'myc-hint', 'Pravidlá mení zakladateľ kanála.'));
					}
					var s6 = vSec(box, '📋 Záznam akcií moderátorov');
					if (!d.modlog || !d.modlog.length) {
						s6.appendChild(el('p', 'myc-hint', 'Zatiaľ žiadne akcie.'));
					}
					(d.modlog || []).forEach(function (l) {
						var lr = el('div', 'myc-logr');
						lr.textContent = l.t + ' · ' + l.who + ' ' + l.what + (l.user ? ' ' + l.user : '') + (l.d ? ' (' + l.d + ')' : '');
						s6.appendChild(lr);
					});
				}
				// akcie
				var bar = el('div', 'myc-setbar');
				var mine = roomById(d.id);
				if (d.kind === 'channel' && !d.myRole && d.pending) {
					vBtn(bar, '⏳ Žiadosť odoslaná · zrušiť', 'myc-btn2', function () {
						jrCancel(d.id, function () {
							openInfo(id);
						});
					});
				} else if (d.kind === 'channel' && !d.myRole) {
					vBtn(bar, d.approve ? 'Požiadať o vstup' : 'Pridať sa', '', function () {
						api('channels/' + d.id + '/join', { method: 'POST', body: {} }).then(function (j) {
							if (jrSent(j)) {
								openInfo(id);
								return;
							}
							goRoom(d.id);
						}, function (e) {
							toast(e.message);
						});
					});
				}
				if (d.myRole) {
					vBtn(bar, mine && mine.muted ? '🔔 Zapnúť zvuk' : '🔕 Stlmiť', 'myc-btn2', function () {
						api('channels/' + d.id + '/mute', { method: 'POST', body: { on: !(mine && mine.muted) } }).then(function () {
							if (mine) {
								mine.muted = !mine.muted;
							}
							openInfo(id);
						});
					});
				}
				if (d.canManage) {
					vBtn(bar, 'Upraviť', 'myc-btn2', function () {
						openChannelForm(d);
					});
				}
				if (d.myRole && d.myRole !== 'owner') {
					var lv = vBtn(bar, d.kind === 'dm' ? 'Zmazať rozhovor' : 'Opustiť kanál', 'myc-btn2', function () {
						if (!lv.dataset.sure) {
							lv.dataset.sure = '1';
							lv.textContent = 'Naozaj?';
							return;
						}
						api('channels/' + d.id + '/leave', { method: 'POST', body: {} }).then(function () {
							S.room = 0;
							toast(d.kind === 'dm' ? 'Rozhovor je odstránený z tvojho zoznamu.' : 'Opustil si kanál.');
							S.set = false;
							closeSettings();
						}, function (e) {
							toast(e.message);
						});
					});
				}
				if (d.canManage && d.kind === 'channel') {
					var del = vBtn(bar, 'Zrušiť kanál', 'myc-btn2 myc-danger', function () {
						if (!del.dataset.sure) {
							del.dataset.sure = '1';
							del.textContent = 'Naozaj zrušiť aj so správami?';
							return;
						}
						api('channels/' + d.id, { method: 'DELETE' }).then(function () {
							S.room = 0;
							toast('Kanál je zrušený.');
							closeSettings();
						}, function (e) {
							toast(e.message);
						});
					});
				}
				vBtn(bar, 'Späť do chatu', 'myc-btn2', closeSettings);
				box.appendChild(bar);
			}, function (e) {
				box.innerHTML = '';
				box.appendChild(el('div', 'myc-empty', e.message));
			});
		});
	};
	var showRooms = function () {
		if (APP) {
			root.classList.toggle('side-open');
			return;
		}
		WT.close(); // 1.0.59: po odchode z vysielačky zoznam miestností nesmie ostať priesvitný
		S.room = 0;
		msgList = null;
		store.set('room', '0');
		renderRooms();
		poll(true);
	};

	// synchronizácia, krok 1 („zvonček“): prehliadač sa pozerá len na malý statický súbor live.json
	// (server zvyčajne odpovie 304 bez WordPressu); celý dopyt ide pri zmene alebo raz za 30 s (kto je online).
	// Tempo: aktívny chat 2 s, bez zmien postupne až 5 s, zatvorený chat 12 s (len prihlásený), skrytá karta nič.
	var schedule = function () {
		clearTimeout(S.timer);
		if ((document.hidden && !notifyOn()) || (!S.open && !S.me)) {
			return;
		}
		if (document.hidden) {
			S.timer = setTimeout(tick, S.wsOk ? 60000 : 30000); // skrytá karta s upozorneniami: pomaly
			return;
		}
		// pri živom spojení (websocket) je zvonček len poistka
		var wait = S.wsOk ? (S.open ? 15000 : 60000) : S.open ? Math.min(5000, 2000 + S.idle * 500) : 12000;
		S.timer = setTimeout(tick, wait);
	};
	// krok 2: živé spojenie s vlastným serverom (Centrifugo), signál „niečo sa zmenilo“ príde okamžite
	var wsTry = 0;
	var wsTimer = 0;
	var wsKick = 0;
	var wsConnect = function () {
		if (!C.ws || S.ws || (document.hidden && !notifyOn()) || (!S.open && !S.me) || !window.WebSocket) {
			return;
		}
		var w;
		try {
			w = new WebSocket(C.ws);
		} catch (e) {
			return;
		}
		S.ws = w;
		var tok = S.wsAnon ? '' : S.wst || C.wsToken || '';
		w.onopen = function () {
			var cmds = [{ id: 1, connect: tok ? { token: tok } : {} }, { id: 2, subscribe: { channel: 'chat:all' } }];
			if (tok) {
				cmds.push({ id: 3, subscribe: { channel: 'chatp:all' } }); // „píše…“ a kto je online (len prihlásení)
			}
			w.send(cmds.map(function (c) {
				return JSON.stringify(c);
			}).join('\n'));
		};
		w.onmessage = function (ev) {
			String(ev.data).split('\n').forEach(function (line) {
				if (!line) {
					return;
				}
				var m;
				try {
					m = JSON.parse(line);
				} catch (e) {
					return;
				}
				if (!Object.keys(m).length) {
					w.send('{}'); // ping, odpoveď pong
					return;
				}
				if (m.id === 1 && m.error) {
					S.wsAnon = true; // kľúč neplatí (napríklad vypršal): ďalšie spojenie bez prihlásenia
				}
				if (m.id === 2 && m.subscribe) {
					S.wsOk = true;
					wsTry = 0;
					schedule();
				}
				if (m.id === 3 && m.subscribe) {
					S.wsAuth = true;
					w.send(JSON.stringify({ id: 4, presence: { channel: 'chatp:all' } }));
				}
				if (m.id === 4 && m.presence) {
					S.pres = {};
					var pr = m.presence.presence || {};
					Object.keys(pr).forEach(function (k) {
						presAdd(pr[k]);
					});
					renderOnline();
				}
				var pu = m.push;
				if (pu && pu.channel === 'chatp:all') {
					if (pu.join || pu.leave) {
						if (pu.join) {
							presAdd(pu.join.info);
						} else if (S.pres && pu.leave.info) {
							delete S.pres[pu.leave.info.client];
						}
						clearTimeout(wsKick); // 1.0.77: zoznam online z webu hneď obnoviť
						wsKick = setTimeout(function () {
							poll(true);
						}, 1200);
					} else if (pu.pub && pu.pub.data && pu.pub.data.t === 'typing' && pu.pub.info) {
						var who = pu.pub.info;
						if (S.me && String(S.me.id) !== String(who.user)) {
							S.typing[who.user] = { room: pu.pub.data.room, name: (who.conn_info && who.conn_info.name) || 'Niekto', until: Date.now() + 4500 };
							renderTyping();
						}
					}
					return;
				}
				var d = m.push && m.push.pub && m.push.pub.data;
				if (d && d.t === 'typing' && d.room) {
					// 1.0.39: „pracuje na odpovedi…“ od servera (asistent My Hermes) – vidia ho aj hostia
					if (!(S.me && String(S.me.id) === String(d.uid))) {
						if (d.stop) {
							delete S.typing['b' + d.uid];
						} else {
							S.typing['b' + d.uid] = { room: Number(d.room), name: d.name || 'Asistent', label: d.label || '', until: Date.now() + Math.min(180, Math.max(3, Number(d.ttl) || 10)) * 1000 };
						}
						renderTyping();
					}
					return;
				}
				if (d && d.v && d.v !== S.v) {
					S.v = d.v;
					S.idle = 0;
					clearTimeout(wsKick);
					wsKick = setTimeout(function () {
						poll(true);
					}, 150);
				}
			});
		};
		w.onclose = function () {
			S.ws = null;
			S.wsOk = false;
			S.wsAuth = false;
			S.pres = null;
			renderOnline();
			schedule();
			clearTimeout(wsTimer);
			wsTry = Math.min(wsTry + 1, 6);
			wsTimer = setTimeout(wsConnect, 2000 * wsTry * wsTry);
		};
		w.onerror = function () {
			try {
				w.close();
			} catch (e) {}
		};
	};
	// kto je online podľa live servera (prihlásení s otvoreným webom alebo chatom), jeden záznam na spojenie
	var presAdd = function (info) {
		if (!info || !info.user) {
			return;
		}
		S.pres = S.pres || {};
		S.pres[info.client] = { id: parseInt(info.user, 10), name: (info.conn_info && info.conn_info.name) || '' };
	};
	// „píše…“: posiela sa najviac raz za 2,5 s, kým človek píše
	var typingAt = 0;
	var sendTyping = function () {
		var now = Date.now();
		if (!S.ws || !S.wsAuth || !S.room || now - typingAt < 2500) {
			return;
		}
		typingAt = now;
		try {
			S.ws.send(JSON.stringify({ id: 9, publish: { channel: 'chatp:all', data: { t: 'typing', room: S.room } } }));
		} catch (e) {}
	};
	var renderTyping = function () {
		var box = panel.querySelector('.myc-typing');
		if (!box) {
			return;
		}
		var now = Date.now();
		var names = [];
		var label = '';
		Object.keys(S.typing).forEach(function (k) {
			var t = S.typing[k];
			if (t.until < now) {
				delete S.typing[k];
			} else if (Number(t.room) === Number(S.room)) {
				names.push(t.name);
				if (t.label) {
					label = t.label;
				}
			}
		});
		box.textContent = names.length ? (names.length === 1 && label ? label : names.length > 2 ? names.length + ' ľudia píšu…' : names.join(' a ') + (names.length > 1 ? ' píšu…' : ' píše…')) : '';
		box.classList.toggle('is-bot', !!(names.length === 1 && label));
		clearTimeout(S.typingT);
		if (names.length) {
			S.typingT = setTimeout(renderTyping, 1000);
		}
	};
	var wsClose = function () {
		clearTimeout(wsTimer);
		if (S.ws) {
			var w = S.ws;
			w.onclose = null;
			S.ws = null;
			S.wsOk = false;
			try {
				w.close();
			} catch (e) {}
		}
	};
	var tick = function () {
		if (!C.live) {
			poll(false);
			return;
		}
		fetch(C.live, { cache: 'no-cache', credentials: 'omit' }).then(function (r) {
			return r.ok ? r.json() : null;
		}).then(function (st) {
			var changed = !!st && S.v !== null && st.v !== S.v;
			if (st) {
				S.v = st.v;
			}
			if (!st || changed || Date.now() - S.lastFull > 30000) {
				if (changed) {
					S.idle = 0;
				}
				poll(false);
			} else {
				S.idle++;
				schedule();
			}
		}, function () {
			poll(false);
		});
	};
	var poll = function (now) {
		if (S.busy && !now) {
			return;
		}
		S.busy = true;
		S.lastFull = Date.now();
		var room = S.open ? S.room : 0;
		if (now) {
			S.idle = 0;
		}
		var q = 'poll?room=' + room + '&after=' + (room ? S.last : 0);
		api(q).then(function (d) {
			if (d.xban) {
				XBan.show(d.xban); // 0.97.0: úplný zákaz v chate
				return;
			}
			if (d.ver && C.jsver && d.ver !== C.jsver) {
				Upd.found(d.ver); // 0.97.1: na serveri je nová verzia chatu
			}
			if (XBan.box) {
				XBan.hide();
				setTimeout(function () {
					poll(true);
				}, 50);
			}
			var unreadBefore = S.rooms.reduce(function (a, r) {
				return a + (r.id !== (S.open ? S.room : -1) && !r.muted ? r.unread : 0);
			}, 0);
			var prevUnread = {};
			var prevRp = {};
			var prevMn = {};
			S.rooms.forEach(function (r) {
				prevUnread[r.id] = r.unread || 0;
				prevRp[r.id] = r.rp || 0;
				prevMn[r.id] = r.mn || 0;
			});
			S.rooms = d.rooms || [];
			// miestnosť otvorená ešte pred načítaním zoznamu: doplniť tlačidlá v hlavičke (🔍, ⓘ)
			if (S.room && !S.set && findBtn.style.display === 'none') {
				var hr = roomById(S.room);
				if (hr) {
					infoBtn.style.display = hr.kind !== 'room' || (S.me && !S.me.guest) ? '' : 'none';
					findBtn.style.display = hr.e2ee ? 'none' : '';
				}
			}
			if (S.startUrl && S.rooms.length) {
				var su = S.startUrl;
				S.startUrl = '';
				if (/[?&]room=\d/.test(su)) {
					setTimeout(function () {
						openFromUrl(su);
						history.replaceState(null, '', location.pathname);
					}, 0);
				}
			}
			S.rooms.forEach(function (x) {
				if (x.onair !== undefined) {
					S.onairId = x.id;
				}
			});
			if ((!d.me || d.me.guest) && S.room && S.rooms.length && !roomById(S.room) && !S.set) {
				if (S.room === S.onairId) {
					toast('LIVE práve skončilo.');
				}
				openRoom(S.rooms[0].id); // hosť: miestnosť, ktorú už nevidí (len verejné miestnosti)
			} else if (S.room && (S.room === S.onairId || S.curKind === 'room') && S.rooms.length && !roomById(S.room) && !S.set) {
				toast(S.room === S.onairId ? 'LIVE práve skončilo.' : '🚫 Do tejto miestnosti teraz nemáš prístup (správca ťa na pár minút vyhodil).');
				openRoom((S.rooms.filter(function (x) {
					return x.slug === 'hlavna';
				})[0] || S.rooms[0]).id);
			}
			var curR = roomById(S.room);
			S.curKind = curR ? curR.kind : S.curKind; // druh otvorenej miestnosti (pre presun pri vyhodení)
			S.canCreate = !!d.canCreate;
			// priateľ je online: upozornenie, keď príde (nie pri prvom načítaní)
			if (S.friends && S.polled && +myPrefs().friend_on) {
				var was = {};
				S.friends.forEach(function (f) {
					was[f.id] = f.on;
				});
				(d.friends || []).forEach(function (f) {
					if (f.on && was[f.id] === false) {
						toast('🟢 ' + f.name + ' je online.');
						notify('Priateľ je online', f.name + ' práve prišiel do chatu Hedlajner.');
						if (myPrefs().sound && myPrefs().status !== 'dnd' && !quietNow()) {
							playSound('pop', 0.6);
						}
					}
				});
			}
			S.friends = d.friends || [];
			S.voice = d.voice || {};
			voiceLeftApply();
			if (APP && S.rooms && S.rooms.length) {
				Panes.restore();
				Panes.tick();
			}
			if (C.onb && !Onb.asked && S.me && !S.me.guest && S.rooms && S.rooms.length) {
				Onb.asked = true;
				setTimeout(function () {
					Onb.open();
				}, 600);
			}
			if (Call && Call.ring) {
				Call.ring(d.ring || []);
			}
			var unreadNow = S.rooms.reduce(function (a, r) {
				return a + (r.id !== (S.open ? S.room : -1) && !r.muted ? r.unread : 0);
			}, 0);
			// zmienka @meno: upozorní aj v stlmenej miestnosti
			var mnR = null;
			if (S.polled) {
				S.rooms.forEach(function (r) {
					if ((r.mn || 0) > (prevMn[r.id] || 0) && !(S.open && r.id === S.room && document.hasFocus())) {
						mnR = mnR || r;
					}
				});
			}
			if (mnR) {
				ding('reply');
				notify('@ Spomenuli ťa', mnR.name + ' · Chat Hedlajner');
			}
			if (S.polled && unreadNow > unreadBefore && !mnR) {
				// zvuk a upozornenie: súkromná správa vždy, kanál a miestnosť len so zapnutým zvončekom
				var pm = null, rm = null, rp = null;
				S.rooms.forEach(function (r) {
					if (r.muted || r.req || r.spam || (r.other && isIgn(r.other.id)) || (r.unread || 0) <= (prevUnread[r.id] || 0) || (S.open && r.id === S.room)) {
						return;
					}
					if ((r.rp || 0) > (prevRp[r.id] || 0)) {
						rp = rp || r; // odpoveď na moju správu upozorní aj bez zvončeka
					}
					if (r.kind === 'dm') {
						pm = pm || r;
					} else if (bellOn(r.id)) {
						rm = rm || r;
					}
				});
				if (pm) {
					ding('pm');
					notify('Súkromná správa na chate Hedlajner', pm.other ? pm.other.name : pm.name);
				} else if (rp) {
					ding('pm');
					notify('↩️ Odpoveď na tvoju správu', rp.name + ' · Chat Hedlajner');
				} else if (rm) {
					ding('room');
					notify('Nová správa: ' + rm.name, 'Chat Hedlajner');
				}
			}
			S.polled = true;
			S.onlineWeb = d.online || [];
			S.gon = d.gon || []; // 1.0.65: hostia online
			S.online = S.onlineWeb;
			if (d.wst) {
				S.wst = d.wst;
				S.wsAnon = false;
			}
			var wasMe = S.me ? (S.me.guest ? 'g' : 'u') : '';
			S.me = d.me || null;
			applySize();
			if (S.me && !S.me.guest) {
				E2E.ensure(); // kľúč tohto prehliadača, aby mi ostatní vedeli šifrovať (raz za spustenie)
			}
			if (APP && S.me && !S.me.guest) {
				var me = root.querySelector('.myc-me');
				me.textContent = '';
				me.appendChild(avatarEl({ name: S.me.name, av: S.me.av, st: S.me.prefs && S.me.prefs.status !== 'invisible' ? S.me.prefs.status : '' }, 'myc-av myc-meav'));
				me.appendChild(document.createTextNode(' ' + S.me.name + ' '));
				var cog = el('span', 'myc-cog');
				cog.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.6 7.6 0 0 0 1.7 1l.3 2.6h4l.4-2.6a7.6 7.6 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>';
				me.appendChild(cog);
				me.title = 'Nastavenia a môj účet';
			}
			if (S.guestTok && !S.me && !C.user) {
				S.guestTok = ''; // kľúč hosťa neplatí
				store.set('guest', '');
			}
			if ((S.me ? (S.me.guest ? 'g' : 'u') : '') !== wasMe && S.open && S.room && !S.set && !foot.querySelector('textarea:focus')) {
				renderComposer();
			}
			if (S.open && (APP || (!S.room && !S.set))) {
				renderRooms();
			}
			if (APP && !S.room && S.rooms.length) {
				openRoom(S.rooms[0].id);
			}
			if (S.open && S.room && room === S.room && !S.set) {
				var cur = roomById(S.room);
				if (cur) {
					headTitle.textContent = (cur.kind === 'channel' ? (cur.icon || '#') + ' ' : '') + cur.name;
				} else if (S.rooms.length) {
					openRoom(S.rooms[0].id); // kanál zrušený alebo ma vyhodili
					return;
				}
				if (!S.last && msgList) {
					var e = msgList.querySelector('.myc-empty');
					if (e) {
						e.textContent = 'Zatiaľ tu nikto nepísal. Napíš prvý!';
					}
				}
				var firstLoad = !S.last;
				addMsgs(d.messages || []);
				if (!S.last) {
					body.scrollTop = body.scrollHeight;
				}
				if (firstLoad && S.unreadRd && S.last) {
					newSep();
				}
				if (S.restorePos && S.last) {
					// vrátiť sa tam, kde som v miestnosti skončil (ak je tá správa ešte načítaná)
					var rp0 = S.restorePos;
					S.restorePos = null;
					var rid0 = S.room;
					findMsg(rp0.id).then(function (rn0) {
						if (rn0 && rid0 === S.room) {
							S.stuck = false;
							S.stickAt = Date.now();
							body.scrollTop += rn0.getBoundingClientRect().top - body.getBoundingClientRect().top - (rp0.off || 0);
							downShow();
						}
					});
				}
				downShow();
			}
			if (d.ttls) {
				S.ttls = d.ttls;
			}
			if (d.exps && msgList) {
				Object.keys(d.exps).forEach(function (id) {
					var n = msgList.querySelector('[data-id="' + id + '"]');
					if (n) {
						var ev = d.exps[id];
						setExp(n, Array.isArray(ev) ? ev[0] : ev, Array.isArray(ev) ? ev[1] : 0);
					}
				});
			}
			(d.edited || []).forEach(function (m) {
				replaceMsg(m); // upravené autorom
			});
			// oznámenie o reštarte servera chatu (z My Hetzner)
			var mb = panel.querySelector('.myc-maint');
			if (d.maint) {
				if (!mb) {
					mb = el('div', 'myc-maint');
					var hd0 = panel.querySelector('.myc-head');
					hd0.parentNode.insertBefore(mb, hd0.nextSibling);
				}
				var left = d.maint.t - Math.floor(Date.now() / 1000);
				mb.textContent = '🔧 ' + (left > 0 ? d.maint.msg : 'Server chatu sa práve reštartuje – o chvíľu bude chat naživo a hovory zase fungovať.');
			} else if (mb) {
				mb.remove();
			}
			(d.gone || []).forEach(function (id) {
				var n = msgList && msgList.querySelector('[data-id="' + id + '"]');
				if (n) {
					n.remove(); // zmazaná správcom
				}
			});
			renderOnline();
			renderBadge();
		}, function () {
			/* spojenie zlyhalo, skúsi sa znova */
		}).then(function () {
			S.busy = false;
			schedule();
		});
	};

	var setOpen = function (on) {
		// 1.0.58: bublina v karte otvorenej pred novou verziou – pri otvorení radšej hneď načítať novú (chat sa po obnovení otvorí sám)
		if (on && !APP && Upd.ver && !Upd.again && !Upd.busy()) {
			store.set('open', '1');
			Upd.go();
			return;
		}
		S.open = on;
		wsConnect();
		panel.classList.toggle('on', on);
		fab.setAttribute('aria-label', on ? 'Zavrieť chat' : 'Otvoriť chat');
		store.set('open', on ? '1' : '0');
		if (on) {
			var last = parseInt(store.get('room') || '0', 10);
			if (last && (roomById(last) || !S.rooms.length)) {
				openRoom(last);
			} else if (APP) {
				poll(true); // prvá miestnosť sa otvorí po načítaní
			} else {
				showRooms();
			}
		} else {
			schedule();
		}
	};
	fab.addEventListener('click', function () {
		setOpen(!S.open);
	});
	panel.addEventListener('click', function (e) {
		var b = e.target.closest('[data-a]');
		if (!b) {
			return;
		}
		if (b.dataset.a === 'close') {
			setOpen(false);
		} else if (b.dataset.a === 'bell') {
			toggleBell();
		} else if (b.dataset.a === 'call') {
			Call.room && Call.rid === S.room ? Call.leave() : Call.join(S.room, '');
		} else if (b.dataset.a === 'pane') {
			if (S.room && !S.set) {
				Panes.open(S.room);
			}
		} else if (b.dataset.a === 'info') {
			S.set ? closeSettings() : openInfo(S.room);
		} else if (b.dataset.a === 'find') {
			S.set ? closeSettings() : openSearch(S.room);
		} else if (b.dataset.a === 'set') {
			S.set ? closeSettings() : openSettings();
		} else if (b.dataset.a === 'back') {
			if (S.set && APP && root.classList.contains('myc-setmode') && root.classList.contains('mode-phone')) {
				root.classList.toggle('side-open'); // telefón: ☰ ukáže záložky nastavení
				return;
			}
			if (S.set) {
				closeSettings();
				return;
			}
			showRooms();
		} else if (b.dataset.a === 'who') {
			// 1.0.65: okienko pod počtom online (smerom dole)
			var wr = b.getBoundingClientRect();
			var pr = panel.getBoundingClientRect(); // poloha voči oknu chatu (panel s rozmazaním je „kontajner“ aj pre fixed)
			whoEl.style.top = Math.round(wr.bottom - pr.top + 6) + 'px';
			whoEl.style.right = Math.max(8, Math.round(pr.right - wr.right - 6)) + 'px';
			whoEl.classList.toggle('on');
		}
	});
	if (APP) {
		// telefón: ťuknutie vedľa vysunutého panela ho zavrie
		panel.addEventListener('click', function (e) {
			if (root.classList.contains('side-open') && !e.target.closest('[data-a="back"]')) {
				root.classList.remove('side-open');
			}
		}, true);
		root.querySelectorAll('.myc-side [data-tab]').forEach(function (b) {
			b.addEventListener('click', function () {
				setTab(b.dataset.tab);
			});
		});
		var gearB = root.querySelector('.myc-gear');
		if (gearB) {
			gearB.addEventListener('click', openSettings);
		}
		if (C.user) {
			root.querySelector('.myc-me').addEventListener('click', openSettings);
		}
	}
	document.addEventListener('keydown', function (e) {
		if (e.key === 'Escape' && root.classList.contains('myc-setmode') && !document.querySelector('.myc-emomk-ov, .myc-lightbox, .myc-emopop')) {
			closeSettings();
			return;
		}
		if (e.key === 'Escape' && S.open && !APP) {
			setOpen(false);
		}
	});
	document.addEventListener('visibilitychange', function () {
		if (!document.hidden) {
			poll(true);
			wsConnect();
		} else if (!notifyOn()) {
			clearTimeout(S.timer);
			wsClose();
		}
	});
	window.MyChat = { open: function () {
		setOpen(true);
	}, settings: openSettings, e2e: E2E, state: S };
	// skript rozšírenia od My Storage (záložka Moje súbory v Nastaveniach)
	if (C.storage && C.storage.js) {
		var mysJs = document.createElement('script');
		mysJs.src = C.storage.js;
		document.head.appendChild(mysJs);
	}

	if (APP && C.join) {
		setOpen(true);
		if (!C.user) {
			openView('Pozvánka do kanála', function (box) {
				box.innerHTML = '';
				box.appendChild(el('div', 'myc-empty', 'Dostal si pozvánku do kanála. Na vstup sa prihlás.'));
				var bar = el('div', 'myc-setbar');
				var lg = el('a', 'myc-btn', 'Prihlásiť sa');
				lg.href = C.login;
				bar.appendChild(lg);
				box.appendChild(bar);
			});
		} else {
			api('join', { method: 'POST', body: { code: C.join } }).then(function (r) {
				try {
					history.replaceState(null, '', location.pathname.replace(/k\/[^/]+\/?$/, ''));
				} catch (e) {}
				if (jrSent(r)) {
					setOpen(true);
					return;
				}
				toast('Vitaj v kanáli ' + r.name + '.');
				goRoom(r.id);
			}, function (e) {
				toast(e.message);
			});
		}
	} else if (APP && C.roomLink) {
		// 1.0.47: pozvánka do miestnosti chat.hedlajner.sk/m/slug
		setOpen(true);
		if (!C.user && !C.roomLink.guest) {
			openView('Pozvánka do miestnosti', function (box) {
				box.innerHTML = '';
				box.appendChild(el('div', 'myc-empty', 'Dostal si pozvánku do miestnosti ' + C.roomLink.name + '. Na vstup sa prihlás alebo si zadarmo vytvor účet.'));
				var bar = el('div', 'myc-setbar');
				var lg = el('a', 'myc-btn', 'Prihlásiť sa / registrovať');
				lg.href = C.login;
				bar.appendChild(lg);
				box.appendChild(bar);
			});
		} else {
			S.startUrl = '?room=' + C.roomLink.id + (C.roomLink.call ? '&call=1' : '');
			try {
				history.replaceState(null, '', location.pathname.replace(/m\/[^/]+\/?$/, ''));
			} catch (e) {}
		}
	} else if (APP && C.profile) {
		// verejný profil chat.hedlajner.sk/u/adresa
		setOpen(true);
		openProfile(C.profile);
	} else if (APP) {
		setOpen(true);
	} else if (store.get('open') === '1') {
		setOpen(true);
	} else if (S.me) {
		poll(true); // počet neprečítaných na bubline
		wsConnect();
	}
})();
