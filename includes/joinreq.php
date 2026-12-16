<?php
/**
 * Žiadosť o vstup do kanála (0.42.0): zakladateľ môže zapnúť „Vstup so schválením“.
 * Kto sa chce pridať (zo zoznamu kanálov alebo cez pozvánku), pošle žiadosť; zakladateľ alebo moderátor ju prijme či odmietne.
 * Kým nie je prijatý, správy kanála nečíta. Kanály bez tohto nastavenia fungujú ako doteraz (vstup hneď).
 * Priame pozvanie konkrétneho človeka moderátorom a správca webu schválenie nepotrebujú.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_JR_MAX = 200; // najviac čakajúcich žiadostí na kanál

function myc_approve_on( $room_id ) {
	return ! empty( ( (array) get_option( 'myc_approve', array() ) )[ (int) $room_id ] );
}

function myc_approve_set( $room_id, $on ) {
	$a = (array) get_option( 'myc_approve', array() );
	if ( $on ) {
		$a[ (int) $room_id ] = 1;
	} else {
		unset( $a[ (int) $room_id ] );
	}
	update_option( 'myc_approve', $a, false );
}

/** Čakajúce žiadosti: user_id => čas. */
function myc_jr_list( $room_id ) {
	return (array) ( ( (array) get_option( 'myc_joinreq', array() ) )[ (int) $room_id ] ?? array() );
}

function myc_jr_save( $room_id, $list ) {
	$all = (array) get_option( 'myc_joinreq', array() );
	if ( $list ) {
		$all[ (int) $room_id ] = $list;
	} else {
		unset( $all[ (int) $room_id ] );
	}
	update_option( 'myc_joinreq', $all, false );
}

function myc_jr_pending( $room_id, $uid ) {
	return $uid && isset( myc_jr_list( $room_id )[ (int) $uid ] );
}

/** Pridá žiadosť a dá vedieť zakladateľovi a moderátorom. Vráti '' alebo chybu. */
function myc_jr_add( $room, $uid ) {
	$l = myc_jr_list( $room['id'] );
	if ( isset( $l[ $uid ] ) ) {
		return '';
	}
	if ( count( $l ) >= MYC_JR_MAX ) {
		return 'Kanál má priveľa čakajúcich žiadostí, skús to neskôr.';
	}
	$l[ (int) $uid ] = time();
	myc_jr_save( $room['id'], $l );
	if ( function_exists( 'myc_push_queue' ) ) {
		global $wpdb;
		foreach ( (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . " WHERE room_id = %d AND role IN ('owner','mod')", $room['id'] ) ) as $m ) {
			myc_push_queue( (int) $m, array( 'k' => 'join', 'title' => '✋ ' . $room['name'] . ' · žiadosť o vstup', 'body' => myc_name( $uid ) . ' sa chce pridať do kanála.', 'url' => myc_push_url( $room['id'] ), 'tag' => 'myc-jr-' . (int) $room['id'] ) );
		}
	}
	myc_bump();
	return '';
}

/** Pre zakladateľa a moderátorov: zoznam žiadostí s menom a avatarom. */
function myc_jr_out( $room_id ) {
	$out = array();
	foreach ( myc_jr_list( $room_id ) as $u => $t ) {
		if ( ! get_userdata( (int) $u ) ) {
			continue;
		}
		$look  = myc_user_look( (int) $u );
		$out[] = array( 'id' => (int) $u, 'name' => myc_name( (int) $u ), 'av' => $look['av'], 'st' => $look['st'], 't' => wp_date( 'j. n. H:i', (int) $t ) );
	}
	return $out;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/channels/(?P<id>\d+)/joinreq', array( 'methods' => 'POST', 'callback' => 'myc_rest_joinreq', 'permission_callback' => 'is_user_logged_in' ) );
} );

/** do=accept|decline (moderátor, user=ID) alebo do=cancel (žiadateľ zruší svoju žiadosť). */
function myc_rest_joinreq( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	$do   = (string) $req->get_param( 'do' );
	if ( ! $room || 'channel' !== $room['kind'] ) {
		return myc_err( 'myc_none', 'Kanál neexistuje.', 404 );
	}
	$l = myc_jr_list( $room['id'] );
	if ( 'cancel' === $do ) {
		unset( $l[ $uid ] );
		myc_jr_save( $room['id'], $l );
		myc_bump();
		return rest_ensure_response( array( 'ok' => true ) );
	}
	if ( ! in_array( myc_role( $room, $uid ), array( 'owner', 'mod' ), true ) && ! current_user_can( 'manage_options' ) ) {
		return myc_err( 'myc_role', 'Žiadosti vybavuje zakladateľ alebo moderátor.', 403 );
	}
	$who = (int) $req->get_param( 'user' );
	if ( ! isset( $l[ $who ] ) ) {
		return myc_err( 'myc_none', 'Táto žiadosť už bola vybavená.', 404 );
	}
	unset( $l[ $who ] );
	myc_jr_save( $room['id'], $l );
	if ( 'accept' === $do ) {
		if ( '' === myc_role( $room, $who ) ) {
			$wpdb->insert( myc_t( 'members' ), array( 'room_id' => $room['id'], 'user_id' => $who, 'role' => 'member', 'joined' => time() ) );
			myc_mark_read( $who, (int) $room['id'], (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(id) FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d', $room['id'] ) ) );
		}
		myc_modlog( $room['id'], $uid, 'jr_ok', $who );
		if ( function_exists( 'myc_push_queue' ) ) {
			myc_push_queue( $who, array( 'k' => 'join', 'title' => '✅ ' . $room['name'], 'body' => 'Tvoja žiadosť o vstup bola prijatá. Môžeš sa zapojiť.', 'url' => myc_push_url( $room['id'] ), 'tag' => 'myc-jr-' . (int) $room['id'] ) );
		}
	} else {
		myc_modlog( $room['id'], $uid, 'jr_no', $who );
	}
	myc_bump();
	return myc_rest_channel_info( $req );
}
