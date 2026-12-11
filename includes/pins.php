<?php
/**
 * Pripnuté správy (0.53.0): navrchu miestnosti, kanála alebo rozhovoru. Pripína správca webu (miestnosti),
 * zakladateľ a moderátori (kanály) a obaja ľudia v súkromnom rozhovore. Najviac 25 na miestnosť.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_pins( $room_id ) {
	static $all = null;
	if ( null === $all ) {
		$all = (array) get_option( 'myc_pins', array() );
	}
	if ( func_num_args() > 1 ) {
		$all[ (int) $room_id ] = func_get_arg( 1 );
		if ( ! $all[ (int) $room_id ] ) {
			unset( $all[ (int) $room_id ] );
		}
		update_option( 'myc_pins', $all, false );
	}
	return array_values( array_map( 'intval', (array) ( $all[ (int) $room_id ] ?? array() ) ) );
}

if ( ! defined( 'MYC_PIN_LEVEL' ) ) {
	define( 'MYC_PIN_LEVEL', 4 );
}

function myc_can_pin( $room, $uid ) {
	if ( ! $uid ) {
		return false;
	}
	if ( user_can( $uid, 'manage_options' ) ) {
		return true;
	}
	// pripínať môže len účet od úrovne 4 v My Users (Robo 17. 11. 2026), a to len tam, kde mu to dovoľuje rola
	if ( ! function_exists( 'my_users_level' ) || my_users_level( $uid ) < MYC_PIN_LEVEL ) {
		return false;
	}
	if ( 'channel' === $room['kind'] ) {
		return in_array( myc_role( $room, $uid ), array( 'owner', 'mod' ), true );
	}
	return 'dm' === $room['kind'] && '' !== myc_role( $room, $uid );
}

/** Pripnuté správy pre prehliadač (zmazané a vypršané vynechá a z pripnutých odstráni). */
function myc_pins_out( $room, $me ) {
	global $wpdb;
	$ids = myc_pins( $room['id'] );
	if ( ! $ids ) {
		return array();
	}
	$mt   = myc_t( 'messages' );
	$rows = $wpdb->get_results( 'SELECT id, user_id, guest, nick, body, e2e, created, deleted, exp FROM ' . $mt . ' WHERE id IN (' . implode( ',', $ids ) . ')', OBJECT_K ); // phpcs:ignore
	$out  = array();
	$keep = array();
	foreach ( $ids as $id ) {
		$r = $rows[ $id ] ?? null;
		if ( ! $r || (int) $r->deleted || ( (int) $r->exp && (int) $r->exp <= time() ) || (int) $r->created < myc_cut( $room ) ) {
			continue;
		}
		$keep[] = $id;
		$guest  = ! (int) $r->user_id && '' !== $r->guest;
		$look   = $guest ? array( 'av' => '' ) : myc_user_look( (int) $r->user_id );
		$out[]  = array(
			'id'   => (int) $r->id,
			'user' => array( 'id' => $guest ? 0 : (int) $r->user_id, 'name' => $guest ? (string) $r->nick : myc_name( (int) $r->user_id ), 'av' => $look['av'] ),
			't'    => (int) $r->created,
			'e2e'  => (bool) (int) $r->e2e,
			'text' => (int) $r->e2e ? '' : mb_substr( (string) myc_decrypt( $r->body ), 0, 400 ),
		);
	}
	if ( count( $keep ) !== count( $ids ) ) {
		myc_pins( $room['id'], $keep );
	}
	return $out;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/messages/(?P<id>\d+)/pin', array( 'methods' => 'POST', 'callback' => 'myc_rest_pin', 'permission_callback' => 'is_user_logged_in' ) );
	register_rest_route( 'my-chat/v1', '/rooms/(?P<id>\d+)/pins', array( 'methods' => 'GET', 'callback' => function ( WP_REST_Request $req ) {
		$me   = get_current_user_id();
		$room = myc_room( (int) $req['id'] );
		if ( ! $room || ! myc_can_read( $room, $me ) ) {
			return new WP_Error( 'myc_none', 'Miestnosť neexistuje.', array( 'status' => 404 ) );
		}
		if ( ! $me ) {
			return rest_ensure_response( array( 'pins' => array(), 'canPin' => false, 'login' => true ) ); // pripnuté len pre prihlásených (0.69.17)
		}
		return rest_ensure_response( array( 'pins' => myc_pins_out( $room, $me ), 'canPin' => myc_can_pin( $room, $me ) ) );
	}, 'permission_callback' => '__return_true' ) );
} );

function myc_rest_pin( WP_REST_Request $req ) {
	global $wpdb;
	$me   = get_current_user_id();
	$m    = $wpdb->get_row( $wpdb->prepare( 'SELECT id, room_id, deleted FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $req['id'] ), ARRAY_A ); // phpcs:ignore
	$room = $m ? myc_room( (int) $m['room_id'] ) : null;
	if ( ! $m || (int) $m['deleted'] || ! $room || ! myc_can_read( $room, $me ) ) {
		return new WP_Error( 'myc_none', 'Správa neexistuje.', array( 'status' => 404 ) );
	}
	if ( ! myc_can_pin( $room, $me ) ) {
		return new WP_Error( 'myc_role', 'Pripínať môže ' . ( 'channel' === $room['kind'] ? 'zakladateľ alebo moderátor kanála.' : 'správca webu.' ), array( 'status' => 403 ) );
	}
	$ids = myc_pins( $room['id'] );
	$on  = null === $req->get_param( 'on' ) ? ! in_array( (int) $m['id'], $ids, true ) : (bool) $req->get_param( 'on' );
	$ids = array_values( array_diff( $ids, array( (int) $m['id'] ) ) );
	if ( $on ) {
		array_unshift( $ids, (int) $m['id'] );
		$ids = array_slice( $ids, 0, 25 );
	}
	myc_pins( $room['id'], $ids );
	if ( 'channel' === $room['kind'] && function_exists( 'myc_modlog' ) ) {
		myc_modlog( $room['id'], $me, $on ? 'pin' : 'unpin', 0, '' );
	}
	myc_bump();
	return rest_ensure_response( array( 'pinned' => $on, 'pins' => myc_pins_out( $room, $me ), 'canPin' => true ) );
}

add_action( 'myc_msg_deleted', function ( $id ) {
	global $wpdb;
	$rid = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT room_id FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $id ) ); // phpcs:ignore
	if ( $rid && in_array( (int) $id, myc_pins( $rid ), true ) ) {
		myc_pins( $rid, array_values( array_diff( myc_pins( $rid ), array( (int) $id ) ) ) );
	}
} );
