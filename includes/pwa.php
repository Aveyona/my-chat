<?php
/**
 * My Chat ako aplikácia (PWA) na chat.hedlajner.sk: manifest, service worker (notifikácie, stránka offline),
 * inštalácia na Android, Windows (Chrome, Edge) a iPhone (Pridať na plochu).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_pwa_icons() {
	$u = MYC_URL . 'assets/icons/';
	return array(
		array( 'src' => $u . 'icon-192.png', 'sizes' => '192x192', 'type' => 'image/png', 'purpose' => 'any' ),
		array( 'src' => $u . 'icon-512.png', 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'any' ),
		array( 'src' => $u . 'maskable-512.png', 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'maskable' ),
	);
}

add_action( 'wp_loaded', function () {
	if ( ! function_exists( 'myc_app_on' ) || ! myc_app_on() || is_admin() || wp_doing_ajax() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
		return;
	}
	$path = (string) wp_parse_url( isset( $_SERVER['REQUEST_URI'] ) ? (string) $_SERVER['REQUEST_URI'] : '/', PHP_URL_PATH );
	if ( '/manifest.webmanifest' === $path ) {
		status_header( 200 );
		header( 'Content-Type: application/manifest+json; charset=utf-8' );
		header( 'Cache-Control: public, max-age=3600' );
		echo wp_json_encode( array(
			'name'             => 'Hedlajner Chat',
			'short_name'       => 'Chat',
			'description'      => 'Chat Hedlajner: miestnosti, kanály, súkromné správy, hlas a vysielačka.',
			'lang'             => 'sk',
			'id'               => '/',
			'start_url'        => '/?pwa=1',
			'scope'            => '/',
			'display'          => 'standalone',
			'display_override' => array( 'window-controls-overlay', 'standalone' ),
			'background_color' => '#0a0a0b',
			'theme_color'      => '#0a0a0b',
			'icons'            => myc_pwa_icons(),
			'categories'       => array( 'social', 'news' ),
		), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
		exit;
	}
	if ( '/sw.js' === $path ) {
		status_header( 200 );
		header( 'Content-Type: application/javascript; charset=utf-8' );
		header( 'Cache-Control: no-cache' );
		header( 'Service-Worker-Allowed: /' );
		echo myc_pwa_sw(); // phpcs:ignore WordPress.Security.EscapeOutput
		exit;
	}
	if ( '/offline' === $path ) {
		status_header( 200 );
		header( 'Content-Type: text/html; charset=utf-8' );
		echo '<!doctype html><html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Chat Hedlajner · offline</title><meta name="theme-color" content="#0a0a0b"></head>'
			. '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0b;color:#e5e7eb;font:16px system-ui,sans-serif;text-align:center">'
			. '<div><img src="' . esc_url( MYC_URL . 'assets/icons/icon-192.png' ) . '" width="96" height="96" alt=""><h1 style="font-size:22px">Si offline</h1><p>Chat Hedlajner sa pripojí, keď bude internet.</p>'
			. '<button onclick="location.reload()" style="padding:10px 18px;border:0;border-radius:10px;background:#e3182b;color:#fff;font:600 15px system-ui">Skúsiť znova</button></div></body></html>';
		exit;
	}
}, 0 );

/** Service worker: stránka offline, notifikácie (push) a klik na notifikáciu (otvorí miestnosť). */
function myc_pwa_sw() {
	$icon  = MYC_URL . 'assets/icons/icon-192.png';
	$badge = MYC_URL . 'assets/icons/badge-96.png';
	$v     = defined( 'MYC_VERSION' ) ? MYC_VERSION : '1';
	return "/* Chat Hedlajner service worker {$v} */
const V = 'myc-{$v}';
self.addEventListener('install', function (e) {
	e.waitUntil(caches.open(V).then(function (c) { return c.addAll(['/offline']); }));
	self.skipWaiting();
});
self.addEventListener('activate', function (e) {
	e.waitUntil(caches.keys().then(function (ks) {
		return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); }));
	}).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
	if (e.request.mode === 'navigate') {
		e.respondWith(fetch(e.request).catch(function () { return caches.match('/offline'); }));
	}
});
self.addEventListener('push', function (e) {
	var d = {};
	try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
	e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
		// chat je práve otvorený a videný: upozorní sám (zvuk), notifikácia netreba
		var seen = cs.some(function (c) { return c.visibilityState === 'visible' && c.focused; });
		if (seen && !d.always) { return; }
		return self.registration.showNotification(d.title || 'Chat Hedlajner', {
			body: d.body || '',
			icon: '{$icon}',
			badge: '{$badge}',
			tag: d.tag || undefined,
			renotify: !!d.tag,
			requireInteraction: !!d.ring,
			vibrate: d.ring ? [300, 150, 300, 150, 300] : [80, 40, 80],
			image: d.image || undefined,
			data: { url: d.url || '/' }
		});
	}));
});
self.addEventListener('notificationclick', function (e) {
	e.notification.close();
	var u = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
	if (u.indexOf(self.location.origin) !== 0) { e.waitUntil(self.clients.openWindow(u)); return; } // článok na webe
	e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
		for (var i = 0; i < cs.length; i++) {
			if (cs[i].url.indexOf(self.location.origin) === 0 && 'focus' in cs[i]) {
				cs[i].postMessage({ myc: 'open', url: u });
				return cs[i].focus();
			}
		}
		return self.clients.openWindow(u);
	}));
});
";
}

/** Hlavička aplikácie: manifest, ikony pre iPhone, farba. */
function myc_pwa_head() {
	if ( ! myc_app_on() ) {
		return;
	}
	echo '<link rel="manifest" href="/manifest.webmanifest">' . "\n";
	echo '<link rel="apple-touch-icon" href="' . esc_url( MYC_URL . 'assets/icons/apple-180.png' ) . '">' . "\n";
	echo '<meta name="apple-mobile-web-app-capable" content="yes">' . "\n";
	echo '<meta name="mobile-web-app-capable" content="yes">' . "\n";
	echo '<meta name="apple-mobile-web-app-title" content="Chat">' . "\n";
	echo '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">' . "\n";
}
