<?php
/**
 * My Chat: zmienky @meno (0.63.0).
 * {prefix}myc_mentions  koho správa spomenula (msg_id, room_id, user_id, created); neprečítaná = msg_id > myc_read[room]
 * Prehliadač pošle pri správe zoznam vybraných ľudí (men); server overí, že @meno je v texte (pri šifrovanej to nevie, verí zoznamu).
 * Spomenutý dostane počet @ v zozname miestností, zvuk, notifikáciu do mobilu a e-mail (keď nie je online, najviac raz za deň).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'plugins_loaded', function () {
	if ( 1 === (int) get_option( 'myc_men_db' ) ) {
		return;
	}
	global $wpdb;
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	dbDelta( 'CREATE TABLE ' . myc_t( 'mentions' ) . ' (
		msg_id bigint(20) unsigned NOT NULL,
		room_id bigint(20) unsigned NOT NULL,
		user_id bigint(20) unsigned NOT NULL,
		created int(10) unsigned NOT NULL,
		PRIMARY KEY  (msg_id,user_id),
		KEY user_id (user_id,msg_id)
	) ' . $wpdb->get_charset_collate() . ';' );
	update_option( 'myc_men_db', 1, false );
} );

/** Uloží zmienky novej správy; vráti spomenutých (ID). Volá rest.php pred myc_sent. */
function myc_men_store( $mid, $room, $me, $text, $e2e, $ids ) {
	global $wpdb;
	$GLOBALS['myc_men_uids'] = array();
	if ( ! $me || 'dm' === $room['kind'] || ! is_array( $ids ) || ! $ids ) {
		return array();
	}
	$out = array();
	foreach ( array_slice( array_unique( array_map( 'intval', $ids ) ), 0, 10 ) as $u ) {
		if ( $u <= 0 || $u === (int) $me || ! get_userdata( $u ) || ! myc_can_read( $room, $u ) || myc_ignored_by( $u, $me ) ) {
			continue;
		}
		if ( ! $e2e && false === mb_stripos( (string) $text, '@' . myc_name( $u ) ) ) {
			continue; // meno z textu medzitým zmazal
		}
		$wpdb->replace( myc_t( 'mentions' ), array( 'msg_id' => (int) $mid, 'room_id' => (int) $room['id'], 'user_id' => $u, 'created' => time() ) );
		$out[] = $u;
		myc_men_mail( $u, $room, $me );
	}
	$GLOBALS['myc_men_uids'] = $out;
	return $out;
}

/** E-mail o zmienke, keď spomenutý nie je online (najviac raz za 24 hodín, bez obsahu správy). */
function myc_men_mail( $to, $room, $from ) {
	global $wpdb;
	if ( ! (int) ( myc_prefs( $to )['mail_mention'] ?? 1 ) ) {
		return;
	}
	$seen = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT seen FROM ' . myc_t( 'presence' ) . ' WHERE user_id = %d', $to ) );
	if ( $seen >= time() - 10 * MINUTE_IN_SECONDS ) {
		return;
	}
	if ( (int) get_user_meta( $to, 'myc_men_mailed', true ) > time() - DAY_IN_SECONDS ) {
		return;
	}
	update_user_meta( $to, 'myc_men_mailed', time() );
	$name = myc_name( $from );
	myc_mail( $to, $name . ' ťa spomenul na chate Hedlajner', array(
		$name . ' ťa spomenul (@' . myc_name( $to ) . ') v miestnosti ' . $room['name'] . ' na chate Hedlajner.',
		'Obsah správy v e-maile nie je. Otvoriť miestnosť: ' . ( function_exists( 'myc_push_url' ) ? myc_push_url( (int) $room['id'] ) : home_url( '/' ) ),
	) );
}

/** Neprečítané zmienky podľa miestností: [room_id => počet]. */
function myc_men_unread( $me, $read ) {
	global $wpdb;
	$out = array();
	$ths = get_user_meta( $me, 'myc_th_seen', true );
	$ths = is_array( $ths ) ? $ths : array();
	foreach ( (array) $wpdb->get_results( $wpdb->prepare( 'SELECT n.room_id, n.msg_id, m.thread FROM ' . myc_t( 'mentions' ) . ' n JOIN ' . myc_t( 'messages' ) . ' m ON m.id = n.msg_id AND m.deleted = 0 WHERE n.user_id = %d AND n.created > %d', $me, time() - 30 * DAY_IN_SECONDS ), ARRAY_A ) as $r ) {
		$rid = (int) $r['room_id'];
		$th  = (int) $r['thread'];
		// zmienka vo vlákne je prečítaná, keď otvorím vlákno; v hlavnom zozname, keď otvorím miestnosť
		if ( (int) $r['msg_id'] > ( $th ? (int) ( $ths[ $th ] ?? 0 ) : (int) ( $read[ $rid ] ?? 0 ) ) ) {
			$out[ $rid ] = ( $out[ $rid ] ?? 0 ) + 1;
		}
	}
	return $out;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/mentions', array( 'methods' => 'GET', 'permission_callback' => 'is_user_logged_in', 'callback' => function () {
		global $wpdb;
		$me    = get_current_user_id();
		$read  = myc_read_map( $me );
		$ths   = get_user_meta( $me, 'myc_th_seen', true );
		$ths   = is_array( $ths ) ? $ths : array();
		$rows  = (array) $wpdb->get_results( $wpdb->prepare( 'SELECT m.* FROM ' . myc_t( 'mentions' ) . ' n JOIN ' . myc_t( 'messages' ) . ' m ON m.id = n.msg_id AND m.deleted = 0 WHERE n.user_id = %d ORDER BY n.msg_id DESC LIMIT 60', $me ), ARRAY_A );
		$rooms = array();
		$out   = array();
		foreach ( $rows as $r ) {
			$rid = (int) $r['room_id'];
			if ( ! isset( $rooms[ $rid ] ) ) {
				$rm            = myc_room( $rid );
				$rooms[ $rid ] = $rm && myc_can_read( $rm, $me ) ? $rm : false;
			}
			if ( ! $rooms[ $rid ] || ( (int) $r['exp'] && (int) $r['exp'] < time() ) || (int) $r['created'] < myc_cut( $rooms[ $rid ] ) ) {
				continue;
			}
			$u     = (int) $r['user_id'];
			$th    = (int) $r['thread'];
			$out[] = array(
				'thr'  => $th,
				'id'   => (int) $r['id'],
				'room' => $rid,
				'rn'   => $rooms[ $rid ]['name'],
				'user' => array_merge( array( 'id' => $u, 'name' => myc_name( $u ) ), myc_user_look( $u ) ),
				'text' => myc_decrypt( $r['body'] ),
				'e2e'  => (bool) (int) $r['e2e'],
				't'    => (int) $r['created'],
				'new'  => (int) $r['id'] > ( $th ? (int) ( $ths[ $th ] ?? 0 ) : (int) ( $read[ $rid ] ?? 0 ) ),
			);
		}
		return rest_ensure_response( array( 'items' => $out ) );
	} ) );
} );

// staré zmienky preč (60 dní)
add_action( 'myc_cleanup', function () {
	global $wpdb;
	$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . myc_t( 'mentions' ) . ' WHERE created < %d', time() - 60 * DAY_IN_SECONDS ) );
} );
