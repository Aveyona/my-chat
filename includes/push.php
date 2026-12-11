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

/** Pošle notifikáciu na jedno zariadenie. Vráti HTTP kód (404 a 410 = odber zanikol). */
function myc_push_one( $sub, $data ) {
	$v = myc_vapid();
	if ( ! $v || empty( $sub['endpoint'] ) ) {
		return 0;
	}
	$body = myc_push_encrypt( wp_json_encode( $data ), $sub['p256dh'], $sub['auth'] );
	if ( null === $body ) {
		return 0;
	}
	$u   = wp_parse_url( $sub['endpoint'] );
	$hdr = myc_b64u( wp_json_encode( array( 'typ' => 'JWT', 'alg' => 'ES256' ) ) ) . '.' . myc_b64u( wp_json_encode( array( 'aud' => $u['scheme'] . '://' . $u['host'], 'exp' => time() + 12 * HOUR_IN_SECONDS, 'sub' => 'mailto:info@hedlajner.sk' ) ) );
	if ( ! openssl_sign( $hdr, $sig, $v['priv'], OPENSSL_ALGO_SHA256 ) ) {
		return 0;
	}
	$jwt = $hdr . '.' . myc_b64u( myc_der_to_raw( $sig ) );
	$r   = wp_remote_post( $sub['endpoint'], array(
		'timeout' => 4,
		'headers' => array(
			'Content-Type'     => 'application/octet-stream',
			'Content-Encoding' => 'aes128gcm',
			'TTL'              => ! empty( $data['ring'] ) ? '60' : '86400',
			'Urgency'          => 'high',
			'Authorization'    => 'vapid t=' . $jwt . ', k=' . $v['pub'],
		),
		'body'    => $body,
	) );
	return is_wp_error( $r ) ? 0 : (int) wp_remote_retrieve_response_code( $r );
}

/** Pošle notifikáciu všetkým zariadeniam používateľa; zaniknuté odbery zmaže. */
function myc_push_user( $uid, $data ) {
	$subs = (array) get_user_meta( $uid, 'myc_push', true );
	if ( ! $subs ) {
		return;
	}
	$p = function_exists( 'myc_prefs' ) ? myc_prefs( $uid ) : array();
	if ( isset( $p['status'] ) && 'dnd' === $p['status'] && empty( $data['ring'] ) ) {
		return; // Nerušiť
	}
	if ( empty( $data['ring'] ) && myc_quiet_now( $p ) ) {
		return; // tichý režim (hovor zvoní aj tak)
	}
	$keep = array();
	foreach ( $subs as $s ) {
		$code = myc_push_one( $s, $data );
		if ( 404 !== $code && 410 !== $code ) {
			$keep[] = $s;
		}
	}
	if ( count( $keep ) !== count( $subs ) ) {
		update_user_meta( $uid, 'myc_push', $keep );
	}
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
			foreach ( $q as $x ) {
				myc_push_user( $x[0], $x[1] );
			}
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
			myc_push_queue( $ou, array( 'title' => '↩️ ' . $name . ' ti odpovedal · ' . ( 'dm' === $room['kind'] ? 'súkromne' : $room['name'] ), 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
		}
	}
	// zmienka @meno (aj v stlmenej miestnosti)
	foreach ( (array) ( $GLOBALS['myc_men_uids'] ?? array() ) as $u ) {
		$u = (int) $u;
		if ( empty( $done[ $u ] ) ) {
			$done[ $u ] = 1;
			myc_push_queue( $u, array( 'title' => '@ ' . $name . ' ťa spomenul · ' . $room['name'], 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
		}
	}
	// súkromná správa
	if ( 'dm' === $room['kind'] ) {
		foreach ( (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d', $room['id'] ) ) as $u ) {
			$u = (int) $u;
			if ( empty( $done[ $u ] ) && ! myc_ignored_by( $u, $me ) && ! myc_dm_request( $room, $u ) && ! ( function_exists( 'myc_spam_room' ) && myc_spam_room( $room, $u ) ) ) { // žiadosť o správu: bez notifikácie
				$done[ $u ] = 1;
				myc_push_queue( $u, array( 'title' => '💬 ' . $name, 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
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
			myc_push_queue( $u, array( 'title' => '🔔 ' . $room['name'] . ' · ' . $name, 'body' => $body, 'url' => myc_push_url( $room['id'] ), 'tag' => $tag, 'room' => (int) $room['id'], 'mid' => (int) $mid ) );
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
		myc_push_queue( (int) $u, array( 'title' => '📞 ' . myc_name( $uid ) . ' ti volá', 'body' => 'Klikni a pripoj sa do hovoru v chate Hedlajner.', 'url' => myc_push_url( $room['id'] ) . '&call=1', 'tag' => 'myc-call-' . (int) $room['id'], 'ring' => 1, 'always' => 1 ) );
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
				myc_push_queue( $uid, array( 'title' => '✅ Notifikácie sú zapnuté', 'body' => 'Takto ti chat Hedlajner oznámi súkromnú správu, odpoveď alebo hovor.', 'url' => myc_push_url( 0 ), 'always' => 1 ) );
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
