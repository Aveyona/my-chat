<?php
/**
 * My Chat: notifikácie Web Push (aj pri zatvorenej aplikácii) bez služby tretej strany.
 * Kľúče VAPID sa vytvoria raz na serveri (option myc_vapid), odbery zariadení sú v user_meta myc_push.
 * Šifrovanie podľa RFC 8291 (aes128gcm) a podpis VAPID (RFC 8292, ES256) cez OpenSSL v PHP.
 * Udalosti: súkromná správa, odpoveď na moju správu, správa v miestnosti so zapnutým zvončekom, prichádzajúci hovor.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_PUSH_MAX_DEV = 8; // najviac zariadení na používateľa

function myc_b64u( $s ) {
	return rtrim( strtr( base64_encode( $s ), '+/', '-_' ), '=' );
}
function myc_b64u_dec( $s ) {
	return base64_decode( strtr( (string) $s, '-_', '+/' ) . str_repeat( '=', ( 4 - strlen( (string) $s ) % 4 ) % 4 ) );
}

/** Surový verejný kľúč P-256 (65 bajtov) z OpenSSL kľúča. */
function myc_ec_raw_pub( $key ) {
	$d = openssl_pkey_get_details( $key );
	return "\x04" . str_pad( $d['ec']['x'], 32, "\0", STR_PAD_LEFT ) . str_pad( $d['ec']['y'], 32, "\0", STR_PAD_LEFT );
}

/** OpenSSL verejný kľúč zo surových 65 bajtov. */
function myc_ec_pub_from_raw( $raw ) {
	$der = hex2bin( '3059301306072a8648ce3d020106082a8648ce3d030107034200' ) . $raw;
	return openssl_pkey_get_public( "-----BEGIN PUBLIC KEY-----\n" . chunk_split( base64_encode( $der ), 64, "\n" ) . "-----END PUBLIC KEY-----\n" );
}

/** Kľúče VAPID (vytvoria sa raz). */
function myc_vapid() {
	$v = get_option( 'myc_vapid' );
	if ( is_array( $v ) && ! empty( $v['priv'] ) && ! empty( $v['pub'] ) ) {
		return $v;
	}
	$k = openssl_pkey_new( array( 'curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC ) );
	if ( ! $k ) {
		return null;
	}
	openssl_pkey_export( $k, $pem );
	$v = array( 'priv' => $pem, 'pub' => myc_b64u( myc_ec_raw_pub( $k ) ) );
	update_option( 'myc_vapid', $v, false );
	return $v;
}

/** DER podpis ECDSA na 64 bajtov r||s (JWT ES256). */
function myc_der_to_raw( $der ) {
	$o = 2;
	if ( ord( $der[1] ) & 0x80 ) {
		$o += ord( $der[1] ) & 0x7f;
	}
	$out = '';
	for ( $i = 0; $i < 2; $i++ ) {
		$len  = ord( $der[ $o + 1 ] );
		$int  = substr( $der, $o + 2, $len );
		$out .= str_pad( ltrim( $int, "\0" ), 32, "\0", STR_PAD_LEFT );
		$o   += 2 + $len;
	}
	return $out;
}

/** Zašifruje obsah pre jedno zariadenie (RFC 8291, aes128gcm). */
function myc_push_encrypt( $payload, $ua_pub_b64, $auth_b64 ) {
	$ua_pub = myc_b64u_dec( $ua_pub_b64 );
	$auth   = myc_b64u_dec( $auth_b64 );
	if ( 65 !== strlen( $ua_pub ) || 16 !== strlen( $auth ) ) {
		return null;
	}
	$eph    = openssl_pkey_new( array( 'curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC ) );
	$as_pub = myc_ec_raw_pub( $eph );
	$peer   = myc_ec_pub_from_raw( $ua_pub );
	$ecdh   = $peer ? openssl_pkey_derive( $peer, $eph, 32 ) : false;
	if ( ! $ecdh ) {
		return null;
	}
	$prk_key = hash_hmac( 'sha256', $ecdh, $auth, true );
	$ikm     = hash_hmac( 'sha256', "WebPush: info\0" . $ua_pub . $as_pub . "\x01", $prk_key, true );
	$salt    = random_bytes( 16 );
	$prk     = hash_hmac( 'sha256', $ikm, $salt, true );
	$cek     = substr( hash_hmac( 'sha256', "Content-Encoding: aes128gcm\0\x01", $prk, true ), 0, 16 );
	$nonce   = substr( hash_hmac( 'sha256', "Content-Encoding: nonce\0\x01", $prk, true ), 0, 12 );
	$tag     = '';
	$ct      = openssl_encrypt( $payload . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16 );
	if ( false === $ct ) {
		return null;
	}
	return $salt . pack( 'N', 4096 ) . chr( 65 ) . $as_pub . $ct . $tag;
}

/**
 * 1.0.42: pripraví notifikáciu pre jedno zariadenie – zašifrovaný obsah (RFC 8291) a podpis VAPID (RFC 8292).
 * Kľúče ostávajú na webe; doručiť ju môže web sám alebo služba webpush na serveri Hetzner.
 */
function myc_push_prep( $sub, $data ) {
	static $jwt = array();
	$v = myc_vapid();
	if ( ! $v || empty( $sub['endpoint'] ) ) {
		return null;
	}
	$body = myc_push_encrypt( wp_json_encode( $data ), $sub['p256dh'] ?? '', $sub['auth'] ?? '' );
	if ( null === $body ) {
		return null;
	}
	$u   = wp_parse_url( $sub['endpoint'] );
	$aud = ( $u['scheme'] ?? 'https' ) . '://' . ( $u['host'] ?? '' );
	if ( empty( $jwt[ $aud ] ) ) {
		$hdr = myc_b64u( wp_json_encode( array( 'typ' => 'JWT', 'alg' => 'ES256' ) ) ) . '.' . myc_b64u( wp_json_encode( array( 'aud' => $aud, 'exp' => time() + 12 * HOUR_IN_SECONDS, 'sub' => 'mailto:' . apply_filters( 'myc_push_contact', 'info@' . preg_replace( '/^www\./', '', (string) wp_parse_url( home_url(), PHP_URL_HOST ) ) ) ) ) );
		if ( ! openssl_sign( $hdr, $sig, $v['priv'], OPENSSL_ALGO_SHA256 ) ) {
			return null;
		}
		$jwt[ $aud ] = $hdr . '.' . myc_b64u( myc_der_to_raw( $sig ) );
	}
	return array(
		'endpoint' => (string) $sub['endpoint'],
		'auth'     => 'vapid t=' . $jwt[ $aud ] . ', k=' . $v['pub'],
		'body'     => $body,
		'ttl'      => ! empty( $data['ring'] ) ? 60 : 86400,
		'urgency'  => ! empty( $data['low'] ) ? 'normal' : 'high',
	);
}

/** Doručí pripravenú notifikáciu priamo z webu. Vráti HTTP kód (404 a 410 = odber zanikol). */
function myc_push_direct( $it ) {
	$r = wp_remote_post( $it['endpoint'], array(
		'timeout' => 4,
		'headers' => array(
			'Content-Type'     => 'application/octet-stream',
			'Content-Encoding' => 'aes128gcm',
			'TTL'              => (string) $it['ttl'],
			'Urgency'          => $it['urgency'],
			'Authorization'    => $it['auth'],
		),
		'body'    => $it['body'],
	) );
	return is_wp_error( $r ) ? 0 : (int) wp_remote_retrieve_response_code( $r );
}

/** Pošle notifikáciu na jedno zariadenie (priamo z webu). Vráti HTTP kód. */
function myc_push_one( $sub, $data ) {
	$it = myc_push_prep( $sub, $data );
	return $it ? myc_push_direct( $it ) : 0;
}

/**
 * 1.0.42: doručenie cez službu webpush na serveri Hetzner (live server My Chatu, /push/send) – jedna dávka pre všetky
 * zariadenia, súbežne, s opakovaním pri dočasnej chybe. Vráti pole kódov podľa poradia, alebo null (web pošle sám).
 */
function myc_push_relay( $items ) {
	$c = function_exists( 'myc_live_server' ) ? myc_live_server() : false;
	if ( ! $c || '0' === (string) get_option( 'myc_push_relay', '1' ) || get_transient( 'myc_push_relay_down' ) ) {
		return null;
	}
	$send = array();
	foreach ( $items as $i => $it ) {
		$send[] = array( 'id' => (string) $i, 'endpoint' => $it['endpoint'], 'auth' => $it['auth'], 'body' => base64_encode( $it['body'] ), 'ttl' => $it['ttl'], 'urgency' => $it['urgency'] );
	}
	$r    = wp_remote_post( $c['url'] . '/push/send', array(
		'timeout' => 20,
		'headers' => array( 'X-API-Key' => $c['key'], 'Content-Type' => 'application/json' ),
		'body'    => wp_json_encode( array( 'items' => $send ) ),
	) );
	$code = is_wp_error( $r ) ? 0 : (int) wp_remote_retrieve_response_code( $r );
	$j    = 200 === $code ? json_decode( wp_remote_retrieve_body( $r ), true ) : null;
	if ( empty( $j['ok'] ) || ! is_array( $j['results'] ?? null ) ) {
		set_transient( 'myc_push_relay_down', is_wp_error( $r ) ? $r->get_error_message() : 'HTTP ' . $code, 5 * MINUTE_IN_SECONDS ); // 5 min posiela web sám
		return null;
	}
	$out = array();
	foreach ( $j['results'] as $x ) {
		$out[ (int) ( $x['id'] ?? -1 ) ] = (int) ( $x['code'] ?? 0 );
	}
	return $out;
}

/** Komu sa notifikácia nepošle (Nerušiť, tichý režim). Vráti odbery zariadení používateľa. */
function myc_push_targets( $uid, $data ) {
	$subs = array_filter( (array) get_user_meta( $uid, 'myc_push', true ), 'is_array' );
	if ( ! $subs || ! empty( $data['always'] ) ) {
		return $subs;
	}
	$p = function_exists( 'myc_prefs' ) ? myc_prefs( $uid ) : array();
	if ( isset( $p['status'] ) && 'dnd' === $p['status'] && empty( $data['ring'] ) ) {
		return array(); // Nerušiť
	}
	if ( empty( $data['ring'] ) && myc_quiet_now( $p ) ) {
		return array(); // tichý režim (hovor zvoní aj tak)
	}
	return $subs;
}

/** Skratka služby notifikácií podľa adresy odberu (do prehľadu). */
function myc_push_service( $ep ) {
	$h = (string) wp_parse_url( (string) $ep, PHP_URL_HOST );
	foreach ( array( 'googleapis.com' => 'Chrome / Android', 'mozilla.com' => 'Firefox', 'apple.com' => 'Safari / iPhone', 'windows.com' => 'Edge (Windows)' ) as $k => $n ) {
		if ( substr( $h, -strlen( $k ) ) === $k ) {
			return $n;
		}
	}
	return $h ? $h : '?';
}

/**
 * 1.0.42: odošle notifikácie – pole [ [ uid, data ], … ]. Najprv cez server Hetzner (jedna dávka), pri výpadku z webu.
 * Zaniknuté odbery (404, 410) zmaže, výsledok zapíše do prehľadu (My Chat → Notifikácie).
 */
function myc_push_flush( $list ) {
	$items = array();
	$meta  = array();
	foreach ( $list as $x ) {
		$uid = (int) $x[0];
		foreach ( myc_push_targets( $uid, $x[1] ) as $sub ) {
			$it = myc_push_prep( $sub, $x[1] );
			if ( $it ) {
				$items[] = $it;
				$meta[]  = array( $uid, $sub['endpoint'], (string) ( $x[1]['k'] ?? '' ), (string) ( $x[1]['title'] ?? '' ) );
			}
		}
	}
	if ( ! $items ) {
		return;
	}
	$codes = myc_push_relay( $items );
	$via   = null === $codes ? 'web' : 'hetzner';
	$gone  = array();
	$log   = (array) get_option( 'myc_push_log', array() );
	$day   = (array) get_option( 'myc_push_day', array() );
	$d     = wp_date( 'Y-m-d' );
	$day[ $d ] = array_merge( array( 'ok' => 0, 'gone' => 0, 'fail' => 0, 'hetzner' => 0, 'web' => 0 ), (array) ( $day[ $d ] ?? array() ) );
	foreach ( $items as $i => $it ) {
		$code = null === $codes ? myc_push_direct( $it ) : (int) ( $codes[ $i ] ?? 0 );
		if ( 404 === $code || 410 === $code ) {
			$gone[ $meta[ $i ][0] ][ $meta[ $i ][1] ] = 1;
			$day[ $d ]['gone']++;
		} elseif ( $code >= 200 && $code < 300 ) {
			$day[ $d ]['ok']++;
		} elseif ( ! ( 0 === $code && 'hetzner' === $via ) ) { // 0 cez Hetzner = skúša znova na pozadí
			$day[ $d ]['fail']++;
		}
		$day[ $d ][ $via ]++;
		$log[] = array( time(), $meta[ $i ][0], $meta[ $i ][2], myc_push_service( $meta[ $i ][1] ), $code, $via, mb_substr( $meta[ $i ][3], 0, 60 ) );
	}
	foreach ( $gone as $uid => $eps ) {
		$keep = array_values( array_filter( (array) get_user_meta( $uid, 'myc_push', true ), function ( $s ) use ( $eps ) {
			return is_array( $s ) && empty( $eps[ $s['endpoint'] ?? '' ] );
		} ) );
		update_user_meta( $uid, 'myc_push', $keep );
	}
	krsort( $day );
	update_option( 'myc_push_log', array_slice( $log, -150 ), false );
	update_option( 'myc_push_day', array_slice( $day, 0, 30, true ), false );
}

/** Pošle notifikáciu všetkým zariadeniam používateľa; zaniknuté odbery zmaže. */
function myc_push_user( $uid, $data ) {
	myc_push_flush( array( array( (int) $uid, $data ) ) );
}

/** Je teraz tichý režim používateľa? (čas webu, napr. 22:00 – 07:00 cez polnoc) */
function myc_quiet_now( $p ) {
	if ( empty( $p['quiet'] ) ) {
		return false;
	}
	$now = wp_date( 'H:i' );
	$a   = (string) ( $p['quiet_from'] ?? '22:00' );
	$b   = (string) ( $p['quiet_to'] ?? '07:00' );
	return $a <= $b ? ( $now >= $a && $now < $b ) : ( $now >= $a || $now < $b );
}

/** Odložená notifikácia (mobil až keď nie som pri počítači): pošle sa, len ak správu medzitým neprečítal. */
add_action( 'myc_push_later', function ( $uid, $data, $room, $mid ) {
	if ( $room && $mid && function_exists( 'myc_read_map' ) ) {
		$read = myc_read_map( (int) $uid );
		if ( (int) ( $read[ (int) $room ] ?? 0 ) >= (int) $mid ) {
			return;
		}
	}
	myc_push_user( (int) $uid, $data );
}, 10, 4 );

/** Fronta notifikácií: odošlú sa až po odpovedi používateľovi (neblokuje odoslanie správy). */
function myc_push_queue( $uid, $data ) {
	$dl = function_exists( 'myc_prefs' ) ? (int) myc_prefs( $uid )['push_delay'] : 0;
	if ( $dl > 0 && empty( $data['ring'] ) && ! empty( $data['mid'] ) ) {
		wp_schedule_single_event( time() + $dl * MINUTE_IN_SECONDS, 'myc_push_later', array( (int) $uid, $data, (int) ( $data['room'] ?? 0 ), (int) $data['mid'] ) );
		return;
	}
	static $q = null;
	if ( null === $q ) {
		$q = array();
		register_shutdown_function( function () use ( &$q ) {
			if ( function_exists( 'fastcgi_finish_request' ) ) {
				fastcgi_finish_request();
			}
			myc_push_flush( $q ); // 1.0.42: jedna dávka pre všetkých (cez server Hetzner)
		} );
	}
	$q[] = array( (int) $uid, $data );
}

/** Adresa miestnosti v aplikácii. */
function myc_push_url( $room_id ) {
	return ( function_exists( 'myc_app_url' ) ? myc_app_url() : home_url( '/' ) ) . '?room=' . (int) $room_id;
}

/** Po odoslaní správy: súkromná správa, odpoveď na moju správu, zvonček v miestnosti. */
add_action( 'myc_sent', function ( $mid, $room, $me, $text, $e2e, $reply_to, $name ) {
	global $wpdb;
	$body = $e2e ? '🔐 Šifrovaná správa' : wp_strip_all_tags( mb_substr( (string) $text, 0, 180 ) );
	$done = array( (int) $me => 1 );
	$tag  = 'myc-room-' . (int) $room['id'];
	// odpoveď na moju správu
	if ( $reply_to ) {
		$ou = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $reply_to ) );
		if ( $ou && empty( $done[ $ou ] ) && myc_can_read( $room, $ou ) && ! myc_ignored_by( $ou, $me ) ) {
			$done[ $ou ] = 1;
			myc_push_queue( $ou, array( 'k' => 'reply', 'title' => '↩️ ' . $name . ' ti odpovedal · ' . ( 'dm' === $room['kind'] ? 'súkromne' : $room['name'] ), 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
		}
	}
	// zmienka @meno (aj v stlmenej miestnosti)
	foreach ( (array) ( $GLOBALS['myc_men_uids'] ?? array() ) as $u ) {
		$u = (int) $u;
		if ( empty( $done[ $u ] ) ) {
			$done[ $u ] = 1;
			myc_push_queue( $u, array( 'k' => 'mention', 'title' => '@ ' . $name . ' ťa spomenul · ' . $room['name'], 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
		}
	}
	// súkromná správa
	if ( 'dm' === $room['kind'] ) {
		foreach ( (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d', $room['id'] ) ) as $u ) {
			$u = (int) $u;
			if ( empty( $done[ $u ] ) && ! myc_ignored_by( $u, $me ) && ! myc_dm_request( $room, $u ) && ! ( function_exists( 'myc_spam_room' ) && myc_spam_room( $room, $u ) ) ) { // žiadosť o správu: bez notifikácie
				$done[ $u ] = 1;
				myc_push_queue( $u, array( 'k' => 'dm', 'title' => '💬 ' . $name, 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
			}
		}
		return;
	}
	// miestnosti a kanály so zapnutým zvončekom: len používatelia s odberom notifikácií
	foreach ( (array) $wpdb->get_col( "SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'myc_push' AND meta_value <> 'a:0:{}'" ) as $u ) { // phpcs:ignore
		$u = (int) $u;
		if ( ! empty( $done[ $u ] ) ) {
			continue;
		}
		$p = myc_prefs( $u );
		if ( in_array( (int) $room['id'], array_map( 'intval', (array) ( $p['bells'] ?? array() ) ), true ) && myc_can_read( $room, $u ) && ! myc_ignored_by( $u, $me ) ) {
			$done[ $u ] = 1;
			myc_push_queue( $u, array( 'k' => 'bell', 'title' => '🔔 ' . $room['name'] . ' · ' . $name, 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
		}
	}
}, 10, 7 );

/** Prichádzajúci hovor v súkromnom rozhovore (najviac raz za minútu). */
function myc_push_ring( $room, $uid ) {
	global $wpdb;
	$k = 'myc_ring_' . (int) $room['id'];
	if ( get_transient( $k ) ) {
		return;
	}
	set_transient( $k, 1, MINUTE_IN_SECONDS );
	if ( function_exists( 'myc_bump' ) ) {
		register_shutdown_function( 'myc_bump' ); // po zápise zvonenia: otvorené chaty si stiahnu stav
	}
	foreach ( (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d AND user_id <> %d', $room['id'], $uid ) ) as $u ) {
		if ( function_exists( 'myc_ring_set' ) ) {
			myc_ring_set( (int) $u, $room, $uid, '' ); // okno prichádzajúceho hovoru v otvorenom chate
		}
		myc_push_queue( (int) $u, array( 'k' => 'call', 'title' => '📞 ' . myc_name( $uid ) . ' ti volá', 'body' => 'Klikni a pripoj sa do hovoru v chate Hedlajner.', 'url' => myc_push_url( $room['id'] ) . '&call=1', 'tag' => 'myc-call-' . (int) $room['id'], 'ring' => 1, 'always' => 1 ) );
	}
}

/** REST: verejný kľúč, prihlásenie a odhlásenie zariadenia. */
add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/push/sub', array(
		'methods'             => 'POST',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function ( WP_REST_Request $req ) {
			$uid = get_current_user_id();
			$ep  = esc_url_raw( (string) $req->get_param( 'endpoint' ), array( 'https' ) );
			$k   = (array) $req->get_param( 'keys' );
			if ( ! $ep || empty( $k['p256dh'] ) || empty( $k['auth'] ) || strlen( $ep ) > 800 ) {
				return new WP_Error( 'myc_push', 'Neplatný odber notifikácií.', array( 'status' => 400 ) );
			}
			$subs = array_values( array_filter( (array) get_user_meta( $uid, 'myc_push', true ), function ( $s ) use ( $ep ) {
				return is_array( $s ) && ( $s['endpoint'] ?? '' ) !== $ep;
			} ) );
			$subs[] = array( 'endpoint' => $ep, 'p256dh' => preg_replace( '/[^A-Za-z0-9_\-]/', '', (string) $k['p256dh'] ), 'auth' => preg_replace( '/[^A-Za-z0-9_\-]/', '', (string) $k['auth'] ), 't' => time(), 'ua' => mb_substr( sanitize_text_field( (string) ( $_SERVER['HTTP_USER_AGENT'] ?? '' ) ), 0, 120 ) );
			update_user_meta( $uid, 'myc_push', array_slice( $subs, -MYC_PUSH_MAX_DEV ) );
			if ( $req->get_param( 'test' ) ) {
				myc_push_queue( $uid, array( 'k' => 'test', 'title' => '✅ Notifikácie sú zapnuté', 'body' => 'Takto ti chat Hedlajner oznámi súkromnú správu, odpoveď alebo hovor.', 'url' => myc_push_url( 0 ), 'always' => 1 ) );
			}
			return rest_ensure_response( array( 'ok' => true, 'devices' => count( $subs ) ) );
		},
	) );
	register_rest_route( 'my-chat/v1', '/push/unsub', array(
		'methods'             => 'POST',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function ( WP_REST_Request $req ) {
			$uid  = get_current_user_id();
			$ep   = (string) $req->get_param( 'endpoint' );
			$subs = array_values( array_filter( (array) get_user_meta( $uid, 'myc_push', true ), function ( $s ) use ( $ep ) {
				return is_array( $s ) && ( $s['endpoint'] ?? '' ) !== $ep;
			} ) );
			update_user_meta( $uid, 'myc_push', $subs );
			return rest_ensure_response( array( 'ok' => true ) );
		},
	) );
} );

/* ---------- 1.0.42: notifikácie o nových článkoch na webe ---------- */

/** Hlavné rubriky webu s článkami (výber v Nastaveniach → Upozornenia). Prázdne = funkcia vypnutá. */
function myc_push_art_cats() {
	if ( '0' === (string) get_option( 'myc_push_articles', '1' ) ) {
		return array();
	}
	$out = array();
	foreach ( get_categories( array( 'parent' => 0, 'hide_empty' => true, 'orderby' => 'count', 'order' => 'DESC', 'number' => 20 ) ) as $c ) {
		if ( (int) $c->term_id !== (int) get_option( 'default_category' ) || $c->count > 3 ) {
			$out[] = array( 'id' => (int) $c->term_id, 'name' => $c->name );
		}
	}
	return $out;
}

/** Nový článok zverejnený (aj naplánovaný): o minútu sa pošle notifikácia (vtedy sú už rubriky aj obrázok). */
add_action( 'wp_after_insert_post', function ( $post_id, $post, $update, $before ) {
	if ( 'post' !== $post->post_type || 'publish' !== $post->post_status || ( $before && 'publish' === $before->post_status ) ) {
		return;
	}
	if ( '0' === (string) get_option( 'myc_push_articles', '1' ) || get_post_meta( $post_id, '_myc_pushed', true ) || ! empty( $post->post_password ) ) {
		return;
	}
	if ( strtotime( $post->post_date_gmt . ' UTC' ) < time() - 2 * DAY_IN_SECONDS ) {
		return; // starý článok (import, obnovenie)
	}
	update_post_meta( $post_id, '_myc_pushed', time() );
	wp_schedule_single_event( time() + MINUTE_IN_SECONDS, 'myc_push_article', array( (int) $post_id ) );
}, 10, 4 );

/** Pošle notifikáciu o článku všetkým, ktorí si ju zapli (podľa rubrík). */
function myc_push_article( $post_id ) {
	global $wpdb;
	$post = get_post( $post_id );
	if ( ! $post || 'publish' !== $post->post_status || ! empty( $post->post_password ) ) {
		return 0;
	}
	$cats = array();
	foreach ( wp_get_post_categories( $post_id ) as $c ) {
		$anc    = get_ancestors( $c, 'category' );
		$cats[] = $anc ? (int) end( $anc ) : (int) $c; // hlavná rubrika
	}
	$names = array();
	foreach ( array_unique( $cats ) as $c ) {
		$t = get_term( $c, 'category' );
		if ( $t && ! is_wp_error( $t ) ) {
			$names[] = $t->name;
		}
	}
	$body = wp_strip_all_tags( has_excerpt( $post ) ? get_the_excerpt( $post ) : strip_shortcodes( $post->post_content ) );
	$data = array(
		'k'     => 'art',
		'title' => '📰 ' . html_entity_decode( get_the_title( $post ), ENT_QUOTES, 'UTF-8' ),
		'body'  => ( $names ? implode( ', ', array_slice( $names, 0, 2 ) ) . ' · ' : '' ) . mb_substr( trim( preg_replace( '/\s+/', ' ', $body ) ), 0, 140 ),
		'url'   => get_permalink( $post ),
		'tag'   => 'myc-art-' . (int) $post_id,
		'low'   => 1,
	);
	$img = get_the_post_thumbnail_url( $post, 'medium_large' );
	if ( $img ) {
		$data['image'] = $img;
	}
	$list = array();
	foreach ( (array) $wpdb->get_col( "SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'myc_push' AND meta_value <> 'a:0:{}'" ) as $u ) { // phpcs:ignore
		$p = myc_prefs( (int) $u );
		if ( empty( $p['art'] ) ) {
			continue;
		}
		$want = array_map( 'intval', (array) ( $p['art_cats'] ?? array() ) );
		if ( $want && ! array_intersect( $want, $cats ) ) {
			continue;
		}
		$list[] = array( (int) $u, $data );
	}
	if ( $list ) {
		myc_push_flush( $list );
	}
	return count( $list );
}
add_action( 'myc_push_article', 'myc_push_article' );

/* ---------- 1.0.42: prehľad notifikácií v administrácii (My Chat → Notifikácie) ---------- */

add_action( 'admin_menu', function () {
	add_submenu_page( 'my-chat', 'My Chat: Notifikácie', 'Notifikácie', 'manage_options', 'my-chat-push', 'myc_admin_push' );
}, 30 );

add_action( 'admin_post_myc_push_admin', function () {
	if ( ! current_user_can( 'manage_options' ) || ! check_admin_referer( 'myc_push_admin' ) ) {
		wp_die( 'Nemáš oprávnenie.' );
	}
	$msg = 'saved';
	if ( isset( $_POST['test'] ) ) {
		$n = count( (array) get_user_meta( get_current_user_id(), 'myc_push', true ) );
		myc_push_flush( array( array( get_current_user_id(), array( 'k' => 'test', 'title' => '✅ Skúšobná notifikácia', 'body' => 'Notifikácie chatu fungujú (odoslané z administrácie).', 'url' => myc_push_url( 0 ), 'always' => 1 ) ) ) );
		$msg = $n ? 'test' : 'nodev';
	} else {
		update_option( 'myc_push_relay', empty( $_POST['relay'] ) ? '0' : '1', false );
		update_option( 'myc_push_articles', empty( $_POST['articles'] ) ? '0' : '1', false );
		delete_transient( 'myc_push_relay_down' );
	}
	wp_safe_redirect( admin_url( 'admin.php?page=my-chat-push&msg=' . $msg ) );
	exit;
} );

function myc_admin_push() {
	global $wpdb;
	$subs  = $wpdb->get_results( "SELECT user_id, meta_value FROM {$wpdb->usermeta} WHERE meta_key = 'myc_push' AND meta_value <> 'a:0:{}'", ARRAY_A ); // phpcs:ignore
	$users = 0;
	$dev   = 0;
	$svc   = array();
	$art   = 0;
	foreach ( $subs as $r ) {
		$list = array_filter( (array) maybe_unserialize( $r['meta_value'] ), 'is_array' );
		if ( ! $list ) {
			continue;
		}
		$users++;
		$dev += count( $list );
		foreach ( $list as $s ) {
			$k         = myc_push_service( $s['endpoint'] ?? '' );
			$svc[ $k ] = ( $svc[ $k ] ?? 0 ) + 1;
		}
		if ( ! empty( myc_prefs( (int) $r['user_id'] )['art'] ) ) {
			$art++;
		}
	}
	arsort( $svc );
	$c      = function_exists( 'myc_live_server' ) ? myc_live_server() : false;
	$health = '';
	$st     = null;
	if ( $c ) {
		$h      = wp_remote_get( $c['url'] . '/push/health', array( 'timeout' => 5 ) );
		$health = is_wp_error( $h ) ? $h->get_error_message() : trim( wp_remote_retrieve_body( $h ) );
		$sr     = wp_remote_get( $c['url'] . '/push/stats', array( 'timeout' => 5, 'headers' => array( 'X-API-Key' => $c['key'] ) ) );
		$st     = is_wp_error( $sr ) ? null : json_decode( wp_remote_retrieve_body( $sr ), true );
	}
	$down = get_transient( 'myc_push_relay_down' );
	$msgs = array( 'saved' => 'Uložené.', 'test' => 'Skúšobná notifikácia odoslaná na tvoje zariadenia – výsledok je v zázname nižšie.', 'nodev' => 'Nemáš zapnuté notifikácie v žiadnom zariadení (chat → Nastavenia → Upozornenia).' );
	$m      = sanitize_key( $_GET['msg'] ?? '' ); // phpcs:ignore
	echo '<div class="wrap"><h1>My Chat – notifikácie</h1>';
	if ( isset( $msgs[ $m ] ) ) {
		echo '<div class="notice notice-success"><p>' . esc_html( $msgs[ $m ] ) . '</p></div>';
	}
	echo '<p>Notifikácie Web Push prídu aj pri zatvorenom chate: súkromná správa, odpoveď, @spomenutie, miestnosť so zvončekom, vlákno, reakcia, hovor a nové články na webe (kto si ich zapne). Web ich zašifruje a podpíše (kľúče ostávajú na webe) a doručí ich služba <code>webpush</code> na serveri Hetzner – všetkým zariadeniam naraz, s opakovaním pri výpadku služby prehliadača. Keď server nefunguje, pošle ich web sám.</p>';
	echo '<h2>Odbery</h2><table class="widefat striped" style="max-width:700px"><tbody>';
	echo '<tr><th style="width:260px">Používatelia so zapnutými notifikáciami</th><td>' . (int) $users . '</td></tr>';
	echo '<tr><th>Zariadenia</th><td>' . (int) $dev . ( $svc ? ' – ' . esc_html( implode( ', ', array_map( function ( $k, $v ) { return $k . ' ' . $v; }, array_keys( $svc ), $svc ) ) ) : '' ) . '</td></tr>';
	echo '<tr><th>Odber nových článkov</th><td>' . (int) $art . '</td></tr>';
	echo '<tr><th>Server Hetzner (webpush)</th><td>' . ( 0 === strpos( $health, 'ok' ) ? '🟢 ' . esc_html( $health ) : '🔴 ' . esc_html( $health ? $health : 'nenastavený live server' ) ) . ( $down ? '<br>⚠️ Posledné odoslanie cez server zlyhalo (' . esc_html( $down ) . ') – do 5 minút posiela web sám.' : '' ) . '</td></tr>';
	if ( is_array( $st ) && ! empty( $st['ok'] ) ) {
		echo '<tr><th>Server za 24 h</th><td>doručené ' . (int) ( $st['day']['ok'] ?? 0 ) . ', zaniknuté odbery ' . (int) ( $st['day']['gone'] ?? 0 ) . ', chyby ' . (int) ( $st['day']['fail'] ?? 0 ) . ' · od štartu služby (' . esc_html( wp_date( 'j. n. H:i', (int) ( ( $st['stats']['since'] ?? 0 ) / 1000 ) ) ) . ') opakovaní ' . (int) ( $st['stats']['retries'] ?? 0 ) . '</td></tr>';
	}
	echo '</tbody></table>';
	echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '" style="margin-top:12px">';
	wp_nonce_field( 'myc_push_admin' );
	echo '<input type="hidden" name="action" value="myc_push_admin">';
	echo '<p><label><input type="checkbox" name="relay" value="1"' . checked( '0' !== (string) get_option( 'myc_push_relay', '1' ), true, false ) . '> Posielať cez server Hetzner (odporúčané)</label><br>';
	echo '<label><input type="checkbox" name="articles" value="1"' . checked( '0' !== (string) get_option( 'myc_push_articles', '1' ), true, false ) . '> Ponúknuť notifikácie o nových článkoch (používateľ si ich zapne v Nastaveniach → Upozornenia, aj po rubrikách)</label></p>';
	echo '<p><button class="button button-primary">Uložiť</button> <button class="button" name="test" value="1">Poslať skúšobnú notifikáciu mne</button></p></form>';
	$day = (array) get_option( 'myc_push_day', array() );
	if ( $day ) {
		echo '<h2>Po dňoch</h2><table class="widefat striped" style="max-width:700px"><thead><tr><th>Deň</th><th>Doručené</th><th>Zaniknuté odbery</th><th>Chyby</th><th>Cez Hetzner</th><th>Z webu</th></tr></thead><tbody>';
		foreach ( array_slice( $day, 0, 14, true ) as $d => $x ) {
			echo '<tr><td>' . esc_html( wp_date( 'j. n. Y', strtotime( $d ) ) ) . '</td><td>' . (int) $x['ok'] . '</td><td>' . (int) $x['gone'] . '</td><td>' . (int) $x['fail'] . '</td><td>' . (int) $x['hetzner'] . '</td><td>' . (int) $x['web'] . '</td></tr>';
		}
		echo '</tbody></table>';
	}
	$log   = array_reverse( (array) get_option( 'myc_push_log', array() ) );
	$kinds = array( 'dm' => 'súkromná', 'reply' => 'odpoveď', 'mention' => '@spomenutie', 'bell' => 'zvonček', 'call' => 'hovor', 'thread' => 'vlákno', 'rx' => 'reakcia', 'join' => 'žiadosť o vstup', 'art' => 'článok', 'test' => 'skúška' );
	echo '<h2>Posledné odoslania</h2>';
	if ( ! $log ) {
		echo '<p>Zatiaľ nič (záznam od verzie 1.0.42).</p>';
	} else {
		echo '<table class="widefat striped"><thead><tr><th>Čas</th><th>Komu</th><th>Druh</th><th>Notifikácia</th><th>Služba</th><th>Výsledok</th><th>Cez</th></tr></thead><tbody>';
		foreach ( array_slice( $log, 0, 50 ) as $x ) {
			$code = (int) $x[4];
			$res  = $code >= 200 && $code < 300 ? '✅ ' . $code : ( 404 === $code || 410 === $code ? '🗑️ odber zanikol' : ( 0 === $code && 'hetzner' === $x[5] ? '🔁 skúša znova' : '❌ ' . ( $code ? $code : 'bez odpovede' ) ) );
			echo '<tr><td>' . esc_html( wp_date( 'j. n. H:i:s', (int) $x[0] ) ) . '</td><td>' . esc_html( function_exists( 'myc_name' ) ? myc_name( (int) $x[1] ) : '#' . (int) $x[1] ) . '</td><td>' . esc_html( $kinds[ $x[2] ] ?? ( $x[2] ? $x[2] : '—' ) ) . '</td><td>' . esc_html( (string) ( $x[6] ?? '' ) ) . '</td><td>' . esc_html( $x[3] ) . '</td><td>' . esc_html( $res ) . '</td><td>' . esc_html( 'hetzner' === $x[5] ? 'Hetzner' : 'web' ) . '</td></tr>';
		}
		echo '</tbody></table>';
	}
	echo '</div>';
}
