<?php
/**
 * My Chat: „zvonček“ (krok 1 synchronizácie). Pri každej zmene (nová správa, zmazanie, zmena miestností)
 * sa zapíše malý statický súbor uploads/my-chat/live.json s číslom poslednej správy v každej miestnosti.
 * Prehliadač sa pozerá len naň: server zvyčajne odpovie 304 bez spúšťania WordPressu. Celý dopyt (REST poll)
 * ide až pri zmene alebo raz za 30 sekúnd (kto je online).
 * Krok 2: ak je nastavený vlastný server (Centrifugo na live.hedlajner.sk, kľúč v wp-content/my-chat-live.php mimo
 * repozitára), rovnaká zmena sa hneď pošle cez websocket do kanála chat:all a prehliadače si správy dotiahnu okamžite.
 * Pri výpadku servera ostáva zvonček.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_live_paths() {
	$u = wp_upload_dir( null, false );
	return array( trailingslashit( $u['basedir'] ) . 'my-chat/live.json', trailingslashit( $u['baseurl'] ) . 'my-chat/live.json' );
}

/** Nastavenie vlastného live servera (súbor wp-content/my-chat-live.php s konštantami MYC_LIVE_URL a MYC_LIVE_KEY). */
function myc_live_server() {
	static $c = null;
	if ( null === $c ) {
		$f = WP_CONTENT_DIR . '/my-chat-live.php';
		if ( file_exists( $f ) ) {
			include_once $f;
		}
		$c = defined( 'MYC_LIVE_URL' ) && defined( 'MYC_LIVE_KEY' ) && MYC_LIVE_URL && MYC_LIVE_KEY ? array( 'url' => untrailingslashit( MYC_LIVE_URL ), 'key' => MYC_LIVE_KEY ) : false;
	}
	return $c;
}

/** Adresa websocketu pre prehliadač (prázdna, ak live server nie je nastavený). */
function myc_live_ws() {
	$c = myc_live_server();
	return $c ? preg_replace( '#^http#', 'ws', $c['url'] ) . '/connection/websocket' : '';
}

/**
 * Prihlasovací kľúč (JWT, HS256) pre websocket prihláseného: sub = id používateľa, info.name = meno v chate.
 * S ním môže prehliadač písať do kanála chatp:all („píše…“) a server pozná, kto je online (presence).
 * Meno sa nedá podvrhnúť, lebo kľúč podpisuje WordPress. Platí 24 hodín, poll ho obnovuje.
 */
function myc_live_token( $uid ) {
	myc_live_server();
	if ( ! $uid || ! defined( 'MYC_LIVE_HMAC' ) || ! MYC_LIVE_HMAC ) {
		return '';
	}
	$b64 = function ( $s ) {
		return rtrim( strtr( base64_encode( $s ), '+/', '-_' ), '=' );
	};
	$h = $b64( wp_json_encode( array( 'alg' => 'HS256', 'typ' => 'JWT' ) ) );
	$p = $b64( wp_json_encode( array( 'sub' => (string) $uid, 'exp' => time() + DAY_IN_SECONDS, 'info' => array( 'name' => myc_name( $uid ), 'st' => function_exists( 'myc_prefs' ) ? myc_prefs( $uid )['status'] : 'online', 'av' => function_exists( 'myc_avatar' ) ? myc_avatar( $uid ) : '' ) ) ) );
	return $h . '.' . $p . '.' . $b64( hash_hmac( 'sha256', $h . '.' . $p, MYC_LIVE_HMAC, true ) );
}

/** Okamžitý signál do kanála live servera (bez čakania na odpoveď). Používa aj My Snooker (kanály snk:). */
function myc_live_send( $channel, $data ) {
	$c = myc_live_server();
	if ( ! $c ) {
		return false;
	}
	// 1.0.40: po odoslaní odpovede (shutdown, fastcgi_finish_request) proces hneď končí a neblokujúca požiadavka by
	// sa nemusela vôbec odoslať – vtedy volajúci zapne filter myc_live_blocking (napr. odpoveď asistenta My Hermes).
	$block = (bool) apply_filters( 'myc_live_blocking', false );
	wp_remote_post( $c['url'] . '/api/publish', array(
		'blocking' => $block,
		'timeout'  => $block ? 3 : 1,
		'headers'  => array( 'X-API-Key' => $c['key'], 'Content-Type' => 'application/json' ),
		'body'     => wp_json_encode( array( 'channel' => (string) $channel, 'data' => $data ) ),
	) );
	return true;
}

/**
 * 1.0.39: „pracuje na odpovedi…“ zo servera (napr. asistent My Hermes) do kanála chat:all – vidia ho všetci v miestnosti,
 * aj hostia. $ttl = ako dlho sa zobrazí (s), $stop = zrušiť. Prehliadač ho zruší aj sám, keď príde správa od $uid.
 */
function myc_live_typing( $room_id, $uid, $label = '', $ttl = 30, $stop = false ) {
	return myc_live_send( 'chat:all', array( 't' => 'typing', 'room' => (int) $room_id, 'uid' => (int) $uid, 'name' => myc_name( (int) $uid ), 'label' => (string) $label, 'ttl' => max( 3, min( 180, (int) $ttl ) ), 'stop' => $stop ? 1 : 0 ) );
}

/** Signál chatu do kanála chat:all. */
function myc_live_publish( $data ) {
	myc_live_send( 'chat:all', $data );
}

function myc_live_url() {
	return myc_live_paths()[1];
}

/** Zapíše live.json. $gone = id zmazaných správ (aby ich prehliadače odstránili). */
function myc_bump( $gone = array() ) {
	global $wpdb;
	$file = myc_live_paths()[0];
	if ( ! wp_mkdir_p( dirname( $file ) ) ) {
		return;
	}
	if ( $gone ) {
		$g = array_slice( array_merge( array_map( 'intval', (array) $gone ), (array) get_option( 'myc_gone', array() ) ), 0, 100 );
		update_option( 'myc_gone', $g, false );
	}
	$rooms = array();
	foreach ( (array) $wpdb->get_results( $wpdb->prepare( 'SELECT room_id, MAX(id) m FROM ' . myc_t( 'messages' ) . ' WHERE created >= %d GROUP BY room_id', time() - MYC_KEEP ), ARRAY_A ) as $r ) {
		$rooms[ (int) $r['room_id'] ] = (int) $r['m'];
	}
	$v    = (int) get_option( 'myc_live_v', 0 ) + 1;
	update_option( 'myc_live_v', $v, false );
	$state = array( 'v' => $v, 't' => time(), 'rooms' => (object) $rooms, 'gone' => array_slice( (array) get_option( 'myc_gone', array() ), 0, 30 ) );
	$data  = wp_json_encode( $state );
	myc_live_publish( $state );
	$tmp  = $file . '.' . wp_rand( 1000, 9999 ) . '.tmp';
	if ( false !== file_put_contents( $tmp, $data ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions
		@chmod( $tmp, 0644 ); // phpcs:ignore
		if ( ! @rename( $tmp, $file ) ) { // phpcs:ignore
			@unlink( $tmp ); // phpcs:ignore
		}
	}
}

// súbor musí existovať (prvé spustenie, zmazaný priečinok)
add_action( 'init', function () {
	if ( ! file_exists( myc_live_paths()[0] ) ) {
		myc_bump();
	}
} );
add_action( 'myc_cleanup', function () {
	myc_bump();
}, 20 );
