<?php
/**
 * My Chat: ankety (0.65.0) – otázka s možnosťami a hlasovaním priamo v správe.
 * {prefix}myc_polls       msg_id, otázka, možnosti (JSON), viac odpovedí, anonymná, koniec (0 = bez konca), zatvorená
 * {prefix}myc_poll_votes  msg_id, opt (poradie možnosti), user_id
 * Správa ankety má text „📊 Anketa: otázka“ (tak ju vidí notifikácia, hľadanie aj starší prehliadač).
 * V šifrovaných rozhovoroch ankety nie sú (server by videl otázku).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_POLL_PREFIX = '📊 Anketa: ';

add_action( 'plugins_loaded', function () {
	if ( 1 === (int) get_option( 'myc_poll_db' ) ) {
		return;
	}
	global $wpdb;
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	$c = $wpdb->get_charset_collate();
	dbDelta( 'CREATE TABLE ' . myc_t( 'polls' ) . " (
		msg_id bigint(20) unsigned NOT NULL,
		q varchar(300) NOT NULL DEFAULT '',
		opts text NOT NULL,
		multi tinyint(1) NOT NULL DEFAULT 0,
		anon tinyint(1) NOT NULL DEFAULT 0,
		closes int(10) unsigned NOT NULL DEFAULT 0,
		closed int(10) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (msg_id)
	) $c;" );
	dbDelta( 'CREATE TABLE ' . myc_t( 'poll_votes' ) . " (
		msg_id bigint(20) unsigned NOT NULL,
		opt tinyint(3) unsigned NOT NULL,
		user_id bigint(20) unsigned NOT NULL,
		created int(10) unsigned NOT NULL,
		PRIMARY KEY  (msg_id,user_id,opt),
		KEY msg (msg_id,opt)
	) $c;" );
	update_option( 'myc_poll_db', 1, false );
} );

/* 0.85.0: štýl ankety (8 vzhľadov) – stĺpec style */
const MYC_POLL_STYLES = array( 'bars', 'donut', 'tiles', 'columns', 'rank', 'neon', 'dots', 'bubbles' );
add_action( 'plugins_loaded', function () {
	if ( 2 <= (int) get_option( 'myc_poll_db2' ) ) {
		return;
	}
	global $wpdb;
	$cols = (array) $wpdb->get_col( 'SHOW COLUMNS FROM ' . myc_t( 'polls' ) );
	if ( $cols && ! in_array( 'style', $cols, true ) ) {
		$wpdb->query( 'ALTER TABLE ' . myc_t( 'polls' ) . " ADD COLUMN style varchar(12) NOT NULL DEFAULT 'bars'" ); // phpcs:ignore
	}
	update_option( 'myc_poll_db2', 2, false );
}, 20 );

/** Anketa pre prehliadač (null, ak správa nie je anketa). */
function myc_poll_out( $mid, $text, $me ) {
	global $wpdb;
	if ( 0 !== strpos( (string) $text, MYC_POLL_PREFIX ) ) {
		return null;
	}
	$p = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'polls' ) . ' WHERE msg_id = %d', (int) $mid ), ARRAY_A );
	if ( ! $p ) {
		return null;
	}
	$opts  = (array) json_decode( $p['opts'], true );
	$votes = (array) $wpdb->get_results( $wpdb->prepare( 'SELECT opt, user_id FROM ' . myc_t( 'poll_votes' ) . ' WHERE msg_id = %d ORDER BY created ASC', (int) $mid ), ARRAY_A );
	$out   = array();
	foreach ( $opts as $i => $t ) {
		$out[ $i ] = array( 't' => (string) $t, 'n' => 0, 'mine' => false, 'who' => array() );
	}
	$voters = array();
	foreach ( $votes as $v ) {
		$i = (int) $v['opt'];
		if ( ! isset( $out[ $i ] ) ) {
			continue;
		}
		++$out[ $i ]['n'];
		$voters[ (int) $v['user_id'] ] = 1;
		if ( (int) $v['user_id'] === (int) $me ) {
			$out[ $i ]['mine'] = true;
		}
		if ( ! (int) $p['anon'] && count( $out[ $i ]['who'] ) < 12 ) {
			$out[ $i ]['who'][] = myc_name( (int) $v['user_id'] );
		}
	}
	$closed = (int) $p['closed'] || ( (int) $p['closes'] && (int) $p['closes'] <= time() );
	// 0.85.0: výsledok až po hlasovaní (alebo po ukončení) – dovtedy server počty ani mená nepošle
	$voted  = false;
	foreach ( $out as $o ) {
		$voted = $voted || $o['mine'];
	}
	$hidden = ! $closed && ! $voted;
	if ( $hidden ) {
		foreach ( $out as $i => $o ) {
			$out[ $i ]['n']   = 0;
			$out[ $i ]['who'] = array();
		}
	}
	$style = in_array( (string) ( $p['style'] ?? '' ), MYC_POLL_STYLES, true ) ? (string) $p['style'] : 'bars';
	return array(
		'q'      => (string) $p['q'],
		'style'  => $style,
		'hidden' => $hidden,
		'opts'   => array_values( $out ),
		'voters' => count( $voters ),
		'multi'  => (bool) (int) $p['multi'],
		'anon'   => (bool) (int) $p['anon'],
		'closes' => (int) $p['closes'],
		'closed' => $closed,
	);
}

/** Smie anketu ukončiť: autor, správca webu, moderátor kanála. */
function myc_poll_can_close( $m, $room, $me ) {
	if ( ! $me ) {
		return false;
	}
	if ( (int) $m['user_id'] === (int) $me || current_user_can( 'manage_options' ) ) {
		return true;
	}
	return 'channel' === $room['kind'] && in_array( myc_role( $room, $me ), array( 'owner', 'mod' ), true );
}

/** Správa ankety a jej miestnosť, ak ju smie čítať. */
function myc_poll_msg( $id, $me ) {
	global $wpdb;
	$m    = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d AND deleted = 0', (int) $id ), ARRAY_A );
	$room = $m ? myc_room( (int) $m['room_id'] ) : null;
	$p    = $m ? $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'polls' ) . ' WHERE msg_id = %d', (int) $id ), ARRAY_A ) : null;
	if ( ! $m || ! $room || ! $p || ! myc_can_read( $room, $me ) ) {
		return new WP_Error( 'myc_none', 'Anketa už neexistuje.', array( 'status' => 404 ) );
	}
	return array( $m, $room, $p );
}

add_action( 'rest_api_init', function () {
	$ns   = 'my-chat/v1';
	$user = 'is_user_logged_in';
	// nová anketa: vytvorí správu cez bežné odoslanie (kontroly práv, limitov, AutoMod) a k nej anketu
	register_rest_route( $ns, '/polls', array( 'methods' => 'POST', 'permission_callback' => $user, 'callback' => function ( WP_REST_Request $req ) {
		global $wpdb;
		$q    = trim( mb_substr( sanitize_text_field( (string) $req->get_param( 'q' ) ), 0, 300 ) );
		$opts = array();
		foreach ( (array) $req->get_param( 'opts' ) as $o ) {
			$o = trim( mb_substr( sanitize_text_field( (string) $o ), 0, 120 ) );
			if ( '' !== $o && ! in_array( $o, $opts, true ) ) {
				$opts[] = $o;
			}
		}
		$opts = array_slice( $opts, 0, 10 );
		if ( mb_strlen( $q ) < 2 ) {
			return new WP_Error( 'myc_poll', 'Napíš otázku.', array( 'status' => 400 ) );
		}
		if ( count( $opts ) < 2 ) {
			return new WP_Error( 'myc_poll', 'Anketa potrebuje aspoň 2 rôzne možnosti.', array( 'status' => 400 ) );
		}
		$room = myc_room( (int) $req->get_param( 'room' ) );
		if ( $room && (int) $room['e2ee'] ) {
			return new WP_Error( 'myc_poll', 'V šifrovanom rozhovore ankety nie sú (server by videl otázku).', array( 'status' => 400 ) );
		}
		$hours = (int) $req->get_param( 'hours' );
		$hours = in_array( $hours, array( 0, 1, 24, 72, 168 ), true ) ? $hours : 0;
		$sub   = new WP_REST_Request( 'POST', '/my-chat/v1/messages' );
		$sub->set_param( 'room', (int) $req->get_param( 'room' ) );
		$sub->set_param( 'text', MYC_POLL_PREFIX . $q );
		$res = myc_rest_send( $sub );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		$msg = $res instanceof WP_REST_Response ? $res->get_data() : (array) $res;
		$mid = (int) ( $msg['id'] ?? 0 );
		if ( ! $mid ) {
			return new WP_Error( 'myc_poll', 'Anketu sa nepodarilo vytvoriť.', array( 'status' => 500 ) );
		}
		$wpdb->insert( myc_t( 'polls' ), array( 'msg_id' => $mid, 'q' => $q, 'opts' => wp_json_encode( $opts, JSON_UNESCAPED_UNICODE ), 'multi' => $req->get_param( 'multi' ) ? 1 : 0, 'anon' => $req->get_param( 'anon' ) ? 1 : 0, 'closes' => $hours ? time() + $hours * HOUR_IN_SECONDS : 0, 'closed' => 0, 'style' => in_array( (string) $req->get_param( 'style' ), MYC_POLL_STYLES, true ) ? (string) $req->get_param( 'style' ) : 'bars' ) );
		myc_mark_edit( $mid, time() ); // prehliadače si dotiahnu správu už s anketou
		$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $mid ), ARRAY_A );
		return rest_ensure_response( myc_msg_out( $r, get_current_user_id() ) );
	} ) );
	// hlasovanie: opts = zvolené možnosti (prázdne = zrušiť môj hlas)
	register_rest_route( $ns, '/polls/(?P<id>\d+)/vote', array( 'methods' => 'POST', 'permission_callback' => $user, 'callback' => function ( WP_REST_Request $req ) {
		global $wpdb;
		$me = get_current_user_id();
		$x  = myc_poll_msg( (int) $req['id'], $me );
		if ( is_wp_error( $x ) ) {
			return $x;
		}
		list( $m, $room, $p ) = $x;
		if ( (int) $p['closed'] || ( (int) $p['closes'] && (int) $p['closes'] <= time() ) ) {
			return new WP_Error( 'myc_poll', 'Anketa je už ukončená.', array( 'status' => 400 ) );
		}
		if ( myc_blocked( $me ) ) {
			return new WP_Error( 'myc_blocked', 'Hlasovať nemôžeš.', array( 'status' => 403 ) );
		}
		$n   = count( (array) json_decode( $p['opts'], true ) );
		$sel = array_values( array_unique( array_filter( array_map( 'intval', (array) $req->get_param( 'opts' ) ), function ( $i ) use ( $n ) {
			return $i >= 0 && $i < $n;
		} ) ) );
		if ( ! (int) $p['multi'] ) {
			$sel = array_slice( $sel, 0, 1 );
		}
		$vt = myc_t( 'poll_votes' );
		$wpdb->delete( $vt, array( 'msg_id' => (int) $m['id'], 'user_id' => $me ) );
		foreach ( $sel as $i ) {
			$wpdb->insert( $vt, array( 'msg_id' => (int) $m['id'], 'opt' => $i, 'user_id' => $me, 'created' => time() ) );
		}
		myc_mark_edit( (int) $m['id'], time() );
		$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $m['id'] ), ARRAY_A );
		return rest_ensure_response( myc_msg_out( $r, $me ) );
	} ) );
	// ukončiť anketu (autor, správca, moderátor)
	register_rest_route( $ns, '/polls/(?P<id>\d+)/close', array( 'methods' => 'POST', 'permission_callback' => $user, 'callback' => function ( WP_REST_Request $req ) {
		global $wpdb;
		$me = get_current_user_id();
		$x  = myc_poll_msg( (int) $req['id'], $me );
		if ( is_wp_error( $x ) ) {
			return $x;
		}
		list( $m, $room ) = $x;
		if ( ! myc_poll_can_close( $m, $room, $me ) ) {
			return new WP_Error( 'myc_role', 'Anketu môže ukončiť len jej autor alebo moderátor.', array( 'status' => 403 ) );
		}
		$wpdb->update( myc_t( 'polls' ), array( 'closed' => time() ), array( 'msg_id' => (int) $m['id'] ) );
		myc_mark_edit( (int) $m['id'], time() );
		$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $m['id'] ), ARRAY_A );
		return rest_ensure_response( myc_msg_out( $r, $me ) );
	} ) );
} );

// zmazaná správa: anketa a hlasy preč
add_action( 'myc_msg_deleted', function ( $id ) {
	global $wpdb;
	$wpdb->delete( myc_t( 'polls' ), array( 'msg_id' => (int) $id ) );
	$wpdb->delete( myc_t( 'poll_votes' ), array( 'msg_id' => (int) $id ) );
} );
