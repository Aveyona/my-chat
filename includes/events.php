<?php
/**
 * My Chat: udalosti (0.82.0) – „Pozeranie zápasu v sobotu o 20:00“ priamo v správe.
 * {prefix}myc_events       msg_id, názov, začiatok, miesto/odkaz, popis, zrušená, pripomenuté
 * {prefix}myc_event_rsvp   msg_id, user_id, odpoveď (1 prídem, 2 možno, 3 nie)
 * Správa udalosti má text „📅 Udalosť: názov“ (notifikácia, hľadanie, starší prehliadač).
 * 15 minút pred začiatkom (WP-Cron každých 5 minút) príde v miestnosti odpoveď ⏰ so zmienkou tých, čo prídu alebo možno.
 * Pridať do kalendára: GET events/<id>/ics. V šifrovaných rozhovoroch udalosti nie sú.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_EVENT_PREFIX = '📅 Udalosť: ';

add_action( 'plugins_loaded', function () {
	if ( 1 === (int) get_option( 'myc_event_db' ) ) {
		return;
	}
	global $wpdb;
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	$c = $wpdb->get_charset_collate();
	dbDelta( 'CREATE TABLE ' . myc_t( 'events' ) . " (
		msg_id bigint(20) unsigned NOT NULL,
		title varchar(160) NOT NULL DEFAULT '',
		starts int(10) unsigned NOT NULL DEFAULT 0,
		place varchar(300) NOT NULL DEFAULT '',
		descr text NULL,
		cancelled int(10) unsigned NOT NULL DEFAULT 0,
		reminded int(10) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (msg_id),
		KEY starts (starts)
	) $c;" );
	dbDelta( 'CREATE TABLE ' . myc_t( 'event_rsvp' ) . " (
		msg_id bigint(20) unsigned NOT NULL,
		user_id bigint(20) unsigned NOT NULL,
		ans tinyint(1) unsigned NOT NULL DEFAULT 1,
		created int(10) unsigned NOT NULL,
		PRIMARY KEY  (msg_id,user_id),
		KEY msg (msg_id,ans)
	) $c;" );
	update_option( 'myc_event_db', 1, false );
} );

/** Udalosť pre prehliadač (null, ak správa nie je udalosť). */
function myc_event_out( $mid, $text, $me ) {
	global $wpdb;
	if ( 0 !== strpos( (string) $text, MYC_EVENT_PREFIX ) ) {
		return null;
	}
	$e = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'events' ) . ' WHERE msg_id = %d', (int) $mid ), ARRAY_A );
	if ( ! $e ) {
		return null;
	}
	$rs   = (array) $wpdb->get_results( $wpdb->prepare( 'SELECT user_id, ans FROM ' . myc_t( 'event_rsvp' ) . ' WHERE msg_id = %d ORDER BY created ASC', (int) $mid ), ARRAY_A );
	$cnt  = array( 1 => 0, 2 => 0, 3 => 0 );
	$who  = array( 1 => array(), 2 => array(), 3 => array() );
	$mine = 0;
	foreach ( $rs as $r ) {
		$a = (int) $r['ans'];
		if ( ! isset( $cnt[ $a ] ) ) {
			continue;
		}
		++$cnt[ $a ];
		if ( count( $who[ $a ] ) < 20 ) {
			$who[ $a ][] = myc_name( (int) $r['user_id'] );
		}
		if ( (int) $r['user_id'] === (int) $me ) {
			$mine = $a;
		}
	}
	return array(
		'title'  => (string) $e['title'],
		'starts' => (int) $e['starts'],
		'when'   => wp_date( 'l j. n. Y \o H:i', (int) $e['starts'] ),
		'place'  => (string) $e['place'],
		'descr'  => (string) $e['descr'],
		'cancel' => (bool) (int) $e['cancelled'],
		'past'   => (int) $e['starts'] < time() - 3 * HOUR_IN_SECONDS,
		'n'      => array( 'yes' => $cnt[1], 'maybe' => $cnt[2], 'no' => $cnt[3] ),
		'who'    => array( 'yes' => $who[1], 'maybe' => $who[2], 'no' => $who[3] ),
		'mine'   => $mine,
	);
}

/** Správa udalosti a jej miestnosť, ak ju smie čítať. */
function myc_event_msg( $id, $me ) {
	global $wpdb;
	$m    = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d AND deleted = 0', (int) $id ), ARRAY_A );
	$room = $m ? myc_room( (int) $m['room_id'] ) : null;
	$e    = $m ? $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'events' ) . ' WHERE msg_id = %d', (int) $id ), ARRAY_A ) : null;
	if ( ! $m || ! $room || ! $e || ! myc_can_read( $room, $me ) ) {
		return new WP_Error( 'myc_none', 'Udalosť už neexistuje.', array( 'status' => 404 ) );
	}
	return array( $m, $room, $e );
}

/** Čas z formulára (YYYY-MM-DDTHH:MM v časovom pásme webu). */
function myc_event_ts( $s ) {
	if ( ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/', (string) $s ) ) {
		return 0;
	}
	try {
		$d = new DateTime( str_replace( 'T', ' ', (string) $s ), wp_timezone() );
	} catch ( Exception $e ) {
		return 0;
	}
	return $d->getTimestamp();
}

add_action( 'rest_api_init', function () {
	$ns   = 'my-chat/v1';
	$user = 'is_user_logged_in';
	// nová udalosť: správa cez bežné odoslanie (práva, limity, AutoMod, pomalý režim) a k nej udalosť
	register_rest_route( $ns, '/events', array( 'methods' => 'POST', 'permission_callback' => $user, 'callback' => function ( WP_REST_Request $req ) {
		global $wpdb;
		$title = trim( mb_substr( sanitize_text_field( (string) $req->get_param( 'title' ) ), 0, 160 ) );
		$place = trim( mb_substr( sanitize_text_field( (string) $req->get_param( 'place' ) ), 0, 300 ) );
		$descr = trim( mb_substr( sanitize_textarea_field( (string) $req->get_param( 'descr' ) ), 0, 1000 ) );
		$ts    = myc_event_ts( $req->get_param( 'starts' ) );
		if ( mb_strlen( $title ) < 2 ) {
			return new WP_Error( 'myc_event', 'Napíš názov udalosti.', array( 'status' => 400 ) );
		}
		if ( ! $ts || $ts < time() - 300 || $ts > time() + 366 * DAY_IN_SECONDS ) {
			return new WP_Error( 'myc_event', 'Zvoľ dátum a čas začiatku (najneskôr o rok).', array( 'status' => 400 ) );
		}
		$room = myc_room( (int) $req->get_param( 'room' ) );
		if ( $room && (int) $room['e2ee'] ) {
			return new WP_Error( 'myc_event', 'V šifrovanom rozhovore udalosti nie sú (server by videl názov).', array( 'status' => 400 ) );
		}
		$sub = new WP_REST_Request( 'POST', '/my-chat/v1/messages' );
		$sub->set_param( 'room', (int) $req->get_param( 'room' ) );
		$sub->set_param( 'text', MYC_EVENT_PREFIX . $title . ' – ' . wp_date( 'j. n. \o H:i', $ts ) );
		$res = myc_rest_send( $sub );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		$msg = $res instanceof WP_REST_Response ? $res->get_data() : (array) $res;
		$mid = (int) ( $msg['id'] ?? 0 );
		if ( ! $mid ) {
			return new WP_Error( 'myc_event', 'Udalosť sa nepodarilo vytvoriť.', array( 'status' => 500 ) );
		}
		$me = get_current_user_id();
		$wpdb->insert( myc_t( 'events' ), array( 'msg_id' => $mid, 'title' => $title, 'starts' => $ts, 'place' => $place, 'descr' => $descr, 'cancelled' => 0, 'reminded' => 0 ) );
		$wpdb->insert( myc_t( 'event_rsvp' ), array( 'msg_id' => $mid, 'user_id' => $me, 'ans' => 1, 'created' => time() ) ); // autor príde
		myc_mark_edit( $mid, time() );
		$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $mid ), ARRAY_A );
		return rest_ensure_response( myc_msg_out( $r, $me ) );
	} ) );
	// odpoveď: ans 1 prídem, 2 možno, 3 nie, 0 zrušiť
	register_rest_route( $ns, '/events/(?P<id>\d+)/rsvp', array( 'methods' => 'POST', 'permission_callback' => $user, 'callback' => function ( WP_REST_Request $req ) {
		global $wpdb;
		$me = get_current_user_id();
		$x  = myc_event_msg( (int) $req['id'], $me );
		if ( is_wp_error( $x ) ) {
			return $x;
		}
		list( $m, , $e ) = $x;
		if ( (int) $e['cancelled'] ) {
			return new WP_Error( 'myc_event', 'Udalosť je zrušená.', array( 'status' => 400 ) );
		}
		if ( myc_blocked( $me ) ) {
			return new WP_Error( 'myc_blocked', 'Odpovedať nemôžeš.', array( 'status' => 403 ) );
		}
		$a = (int) $req->get_param( 'ans' );
		$t = myc_t( 'event_rsvp' );
		$wpdb->delete( $t, array( 'msg_id' => (int) $m['id'], 'user_id' => $me ) );
		if ( in_array( $a, array( 1, 2, 3 ), true ) ) {
			$wpdb->insert( $t, array( 'msg_id' => (int) $m['id'], 'user_id' => $me, 'ans' => $a, 'created' => time() ) );
		}
		myc_mark_edit( (int) $m['id'], time() );
		$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $m['id'] ), ARRAY_A );
		return rest_ensure_response( myc_msg_out( $r, $me ) );
	} ) );
	// zrušiť udalosť (autor, správca, moderátor kanála)
	register_rest_route( $ns, '/events/(?P<id>\d+)/cancel', array( 'methods' => 'POST', 'permission_callback' => $user, 'callback' => function ( WP_REST_Request $req ) {
		global $wpdb;
		$me = get_current_user_id();
		$x  = myc_event_msg( (int) $req['id'], $me );
		if ( is_wp_error( $x ) ) {
			return $x;
		}
		list( $m, $room ) = $x;
		if ( ! myc_poll_can_close( $m, $room, $me ) ) {
			return new WP_Error( 'myc_role', 'Udalosť môže zrušiť len jej autor alebo moderátor.', array( 'status' => 403 ) );
		}
		$wpdb->update( myc_t( 'events' ), array( 'cancelled' => time() ), array( 'msg_id' => (int) $m['id'] ) );
		myc_mark_edit( (int) $m['id'], time() );
		$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $m['id'] ), ARRAY_A );
		return rest_ensure_response( myc_msg_out( $r, $me ) );
	} ) );
	// pridať do kalendára (.ics)
	register_rest_route( $ns, '/events/(?P<id>\d+)/ics', array( 'methods' => 'GET', 'permission_callback' => $user, 'callback' => function ( WP_REST_Request $req ) {
		$x = myc_event_msg( (int) $req['id'], get_current_user_id() );
		if ( is_wp_error( $x ) ) {
			return $x;
		}
		list( $m, $room, $e ) = $x;
		$esc = function ( $s ) {
			return str_replace( array( '\\', ';', ',', "\r\n", "\n" ), array( '\\\\', '\\;', '\\,', '\\n', '\\n' ), (string) $s );
		};
		$url = ( function_exists( 'myc_app_url' ) ? myc_app_url() : home_url( '/' ) ) . '#m' . (int) $m['id'];
		$ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Hedlajner//My Chat//SK\r\nCALSCALE:GREGORIAN\r\nBEGIN:VEVENT\r\n" .
			'UID:myc-event-' . (int) $m['id'] . '@' . wp_parse_url( home_url(), PHP_URL_HOST ) . "\r\n" .
			'DTSTAMP:' . gmdate( 'Ymd\THis\Z' ) . "\r\n" .
			'DTSTART:' . gmdate( 'Ymd\THis\Z', (int) $e['starts'] ) . "\r\n" .
			'DTEND:' . gmdate( 'Ymd\THis\Z', (int) $e['starts'] + 2 * HOUR_IN_SECONDS ) . "\r\n" .
			'SUMMARY:' . $esc( $e['title'] ) . "\r\n" .
			( '' !== $e['place'] ? 'LOCATION:' . $esc( $e['place'] ) . "\r\n" : '' ) .
			'DESCRIPTION:' . $esc( trim( $e['descr'] . "\n\n" . myc_brand( 'app' ) . ' – ' . $room['name'] . "\n" . $url ) ) . "\r\n" .
			"BEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nDESCRIPTION:" . $esc( $e['title'] ) . "\r\nEND:VALARM\r\n" .
			"END:VEVENT\r\nEND:VCALENDAR\r\n";
		header( 'Content-Type: text/calendar; charset=utf-8' );
		header( 'Content-Disposition: attachment; filename="udalost-' . (int) $m['id'] . '.ics"' );
		echo $ics; // phpcs:ignore WordPress.Security.EscapeOutput
		exit;
	} ) );
} );

/* ------------------------------------------------------------------ pripomenutie 15 minút pred začiatkom */

add_filter( 'cron_schedules', function ( $s ) {
	$s['myc_5min'] = array( 'interval' => 5 * MINUTE_IN_SECONDS, 'display' => 'Každých 5 minút (My Chat)' );
	return $s;
} );

add_action( 'init', function () {
	if ( ! wp_next_scheduled( 'myc_events_tick' ) ) {
		wp_schedule_event( time() + 60, 'myc_5min', 'myc_events_tick' );
	}
}, 34 );

add_action( 'myc_events_tick', 'myc_events_remind' );

function myc_events_remind() {
	global $wpdb;
	if ( 1 !== (int) get_option( 'myc_event_db' ) ) {
		return;
	}
	$now  = time();
	$rows = (array) $wpdb->get_results( $wpdb->prepare( 'SELECT e.*, m.room_id, m.user_id FROM ' . myc_t( 'events' ) . ' e JOIN ' . myc_t( 'messages' ) . ' m ON m.id = e.msg_id WHERE e.reminded = 0 AND e.cancelled = 0 AND m.deleted = 0 AND e.starts > %d AND e.starts <= %d LIMIT 20', $now - 10 * MINUTE_IN_SECONDS, $now + 16 * MINUTE_IN_SECONDS ), ARRAY_A );
	foreach ( $rows as $e ) {
		$wpdb->update( myc_t( 'events' ), array( 'reminded' => $now ), array( 'msg_id' => (int) $e['msg_id'] ) );
		$room = myc_room( (int) $e['room_id'] );
		if ( ! $room || ! (int) $room['active'] ) {
			continue;
		}
		$uids  = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'event_rsvp' ) . ' WHERE msg_id = %d AND ans IN (1,2) ORDER BY created ASC LIMIT 10', (int) $e['msg_id'] ) ) );
		$names = array_map( function ( $u ) {
			return '@' . myc_name( $u );
		}, $uids );
		$min   = max( 1, (int) round( ( (int) $e['starts'] - $now ) / 60 ) );
		$text  = '⏰ ' . ( (int) $e['starts'] > $now ? 'O ' . $min . ' min začína' : 'Práve začína' ) . ': **' . $e['title'] . '**' . ( '' !== $e['place'] ? ' · ' . $e['place'] : '' ) . ( $names ? "\n" . implode( ' ', $names ) : '' );
		$by    = (int) $e['user_id'];
		$wpdb->insert( myc_t( 'messages' ), array( 'room_id' => (int) $room['id'], 'user_id' => $by, 'guest' => '', 'nick' => '', 'body' => myc_encrypt( $text ), 'created' => $now, 'e2e' => 0, 'exp' => 0, 'reply_to' => (int) $e['msg_id'] ) );
		$id = (int) $wpdb->insert_id;
		if ( ! $id ) {
			continue;
		}
		if ( function_exists( 'myc_men_store' ) ) {
			myc_men_store( $id, $room, $by, $text, false, array_values( array_diff( $uids, array( $by ) ) ) ); // upozornenie účastníkom
		}
		do_action( 'myc_sent', $id, $room, $by, $text, false, (int) $e['msg_id'], myc_name( $by ) );
	}
	if ( $rows ) {
		myc_bump();
	}
}
