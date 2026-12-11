<?php
/**
 * Moje údaje (0.61.0): stiahnutie vlastných údajov z chatu (JSON) a zmazanie všetkých vlastných správ.
 * Šifrované správy (end-to-end) sa exportujú len ako záznam bez textu – server ich nevie prečítať.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/mydata', array( 'methods' => 'GET', 'callback' => 'myc_rest_mydata', 'permission_callback' => 'is_user_logged_in' ) );
	register_rest_route( 'my-chat/v1', '/mydata/stats', array( 'methods' => 'GET', 'callback' => function () {
		global $wpdb;
		$me = get_current_user_id();
		return rest_ensure_response( array( 'messages' => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'messages' ) . ' WHERE user_id = %d AND deleted = 0', $me ) ) ) );
	}, 'permission_callback' => 'is_user_logged_in' ) );
	register_rest_route( 'my-chat/v1', '/mydata/delete', array( 'methods' => 'POST', 'callback' => 'myc_rest_mydata_delete', 'permission_callback' => 'is_user_logged_in' ) );
} );

function myc_rest_mydata() {
	global $wpdb;
	$me = get_current_user_id();
	$k  = 'myc_exp_' . $me;
	if ( get_transient( $k ) ) {
		return new WP_Error( 'myc_rate', 'Údaje si môžeš stiahnuť najviac raz za 5 minút.', array( 'status' => 429 ) );
	}
	set_transient( $k, 1, 5 * MINUTE_IN_SECONDS );
	$names = function ( $ids ) {
		return array_values( array_map( function ( $u ) {
			return array( 'id' => (int) $u, 'meno' => myc_name( (int) $u ) );
		}, array_filter( (array) $ids, 'get_userdata' ) ) );
	};
	$rooms = array();
	$rn    = function ( $rid ) use ( &$rooms, $me ) {
		if ( ! isset( $rooms[ $rid ] ) ) {
			$r              = myc_room( $rid );
			$rooms[ $rid ] = ! $r ? '?' : ( 'dm' === $r['kind'] ? 'Súkromne: ' . myc_name( myc_dm_other( $r, $me ) ) : $r['name'] );
		}
		return $rooms[ $rid ];
	};
	$msgs = array();
	$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT id, room_id, body, e2e, created, edited, exp, reply_to FROM ' . myc_t( 'messages' ) . ' WHERE user_id = %d AND deleted = 0 ORDER BY id ASC LIMIT 50000', $me ), ARRAY_A ); // phpcs:ignore
	foreach ( (array) $rows as $r ) {
		$msgs[] = array(
			'id'        => (int) $r['id'],
			'miestnost' => $rn( (int) $r['room_id'] ),
			'cas'       => wp_date( 'Y-m-d H:i:s', (int) $r['created'] ),
			'text'      => (int) $r['e2e'] ? null : (string) myc_decrypt( $r['body'] ),
			'sifrovana' => (bool) (int) $r['e2e'],
			'upravena'  => (int) $r['edited'] ? wp_date( 'Y-m-d H:i:s', (int) $r['edited'] ) : null,
			'zmaze_sa'  => (int) $r['exp'] ? wp_date( 'Y-m-d H:i:s', (int) $r['exp'] ) : null,
			'odpoved_na' => (int) $r['reply_to'] ? (int) $r['reply_to'] : null,
		);
	}
	$chans = array();
	foreach ( myc_my_rooms( $me ) as $r ) {
		if ( 'channel' === $r['kind'] ) {
			$chans[] = array( 'nazov' => $r['name'], 'rola' => $r['my_role'] );
		}
	}
	$p = myc_prefs( $me );
	return rest_ensure_response( array(
		'chat'        => 'Chat Hedlajner',
		'vytvorene'   => wp_date( 'Y-m-d H:i:s' ),
		'ucet'        => array( 'id' => $me, 'meno_v_chate' => myc_name( $me ), 'adresa_profilu' => function_exists( 'myc_profile_url' ) ? myc_profile_url( $me ) : '' ),
		'nastavenia'  => $p,
		'priatelia'   => $names( myc_friends( $me ) ),
		'zablokovani' => $names( myc_blocks( $me ) ),
		'ignorovani'  => $names( function_exists( 'myc_ignores' ) ? myc_ignores( $me ) : array() ),
		'poznamky'    => (array) get_user_meta( $me, 'myc_notes', true ),
		'kanaly'      => $chans,
		'spravy'      => $msgs,
		'poznamka'    => 'Šifrované správy (sifrovana: true) server nevie prečítať, preto sú bez textu. Prílohy sú v správach ako odkazy.',
	) );
}

/** Zmaže moje správy po dávkach (500); prehliadač volá znova, kým ostáva > 0. */
function myc_rest_mydata_delete( WP_REST_Request $req ) {
	global $wpdb;
	$me = get_current_user_id();
	if ( 'ZMAZAŤ' !== (string) $req->get_param( 'confirm' ) ) {
		return new WP_Error( 'myc_confirm', 'Na potvrdenie napíš ZMAZAŤ.', array( 'status' => 400 ) );
	}
	$mt  = myc_t( 'messages' );
	$ids = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( "SELECT id FROM $mt WHERE user_id = %d AND deleted = 0 ORDER BY id DESC LIMIT 500", $me ) ) ); // phpcs:ignore
	$now = time();
	foreach ( $ids as $i => $id ) {
		$wpdb->update( $mt, array( 'body' => myc_encrypt( '' ), 'e2e' => 0, 'deleted' => $now, 'edited' => $now ), array( 'id' => $id ) );
		if ( $i < 100 ) {
			myc_mark_edit( $id, $now ); // otvorené prehliadače prekreslia najnovšie
		}
		do_action( 'myc_msg_deleted', $id ); // prílohy (My Storage), pripnuté, reakcie
	}
	delete_transient( 'myc_act_' . $me );
	$left = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $mt WHERE user_id = %d AND deleted = 0", $me ) ); // phpcs:ignore
	return rest_ensure_response( array( 'deleted' => count( $ids ), 'left' => $left ) );
}
