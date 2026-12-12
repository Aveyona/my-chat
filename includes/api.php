<?php
/**
 * My Chat: API jadra pre nadstavby (1.0.31, docs/ARCHITEKTURA.md).
 * Funkcie označené @api sú stabilné – pri zmene sa zachová spätná kompatibilita. Verzia API: MYC_API.
 * Nadstavba overí jadro: defined( 'MYC_API' ) && MYC_API >= 1.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_API = 2; // 2 (1.0.33): hovory LiveKit pre nadstavby

/**
 * @api Miestnosť podľa adresy (slug) alebo null.
 */
function myc_api_room( $slug ) {
	global $wpdb;
	$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'rooms' ) . ' WHERE slug = %s', sanitize_title( $slug ) ), ARRAY_A );
	return $r ? $r : null;
}

/**
 * @api Založí miestnosť, ak ešte neexistuje (podľa slug), inak vráti existujúcu. Vráti id.
 * $args: name, descr, grp, sort, icon, kind ('room' = verejná miestnosť, 'channel' = kanál s členmi),
 *        vis ('public' | 'private'), ro (len správca / zakladateľ píše), guest_read, owner (pri kind channel), active.
 */
function myc_api_room_ensure( $slug, $args = array() ) {
	global $wpdb;
	$slug = sanitize_title( $slug );
	$old  = myc_api_room( $slug );
	if ( $old ) {
		return (int) $old['id'];
	}
	$a    = wp_parse_args( $args, array(
		'name'       => $slug,
		'descr'      => '',
		'grp'        => 'general',
		'sort'       => 0,
		'icon'       => '',
		'kind'       => 'room',
		'vis'        => 'public',
		'ro'         => 0,
		'guest_read' => 0,
		'owner'      => 0,
		'active'     => 1,
	) );
	$kind = in_array( $a['kind'], array( 'room', 'channel' ), true ) ? $a['kind'] : 'room';
	$wpdb->insert( myc_t( 'rooms' ), array(
		'slug'       => $slug,
		'name'       => mb_substr( (string) $a['name'], 0, 80 ),
		'descr'      => mb_substr( (string) $a['descr'], 0, 190 ),
		'grp'        => sanitize_key( $a['grp'] ),
		'sort'       => (int) $a['sort'],
		'icon'       => mb_substr( (string) $a['icon'], 0, 16 ),
		'kind'       => $kind,
		'vis'        => 'private' === $a['vis'] ? 'private' : 'public',
		'ro'         => (int) (bool) $a['ro'],
		'guest_read' => (int) (bool) $a['guest_read'],
		'owner'      => (int) $a['owner'],
		'active'     => (int) (bool) $a['active'],
		'keep'       => 0,
		'secret'     => 0,
		'created'    => time(),
	) );
	$id = (int) $wpdb->insert_id;
	if ( $id && 'channel' === $kind && (int) $a['owner'] ) {
		myc_api_member_set( $id, (int) $a['owner'], 'owner' );
	}
	if ( $id ) {
		myc_bump();
	}
	return $id;
}

/**
 * @api Zmení vlastnosti miestnosti (name, descr, sort, icon, vis, ro, guest_read, owner, active).
 */
function myc_api_room_update( $id, $fields ) {
	global $wpdb;
	$ok  = array( 'name', 'descr', 'sort', 'icon', 'vis', 'ro', 'guest_read', 'owner', 'active' );
	$set = array_intersect_key( (array) $fields, array_flip( $ok ) );
	if ( $set ) {
		$wpdb->update( myc_t( 'rooms' ), $set, array( 'id' => (int) $id ) );
		myc_bump();
	}
}

/**
 * @api Zmaže miestnosť aj so správami a členmi.
 */
function myc_api_room_delete( $id ) {
	myc_channel_remove( (int) $id );
}

/**
 * @api Zmaže všetky správy v miestnosti (napr. po skončení stretnutia).
 */
function myc_api_room_clear( $id ) {
	global $wpdb;
	$wpdb->delete( myc_t( 'messages' ), array( 'room_id' => (int) $id ) );
	myc_bump();
}

/**
 * @api Pridá člena alebo zmení jeho rolu (owner, mod, member).
 */
function myc_api_member_set( $room_id, $uid, $role = 'member' ) {
	global $wpdb;
	$role = in_array( $role, array( 'owner', 'mod', 'member' ), true ) ? $role : 'member';
	$wpdb->replace( myc_t( 'members' ), array( 'room_id' => (int) $room_id, 'user_id' => (int) $uid, 'role' => $role, 'joined' => time(), 'muted' => 0 ) );
	myc_bump();
}

/**
 * @api Odoberie člena.
 */
function myc_api_member_remove( $room_id, $uid ) {
	global $wpdb;
	$wpdb->delete( myc_t( 'members' ), array( 'room_id' => (int) $room_id, 'user_id' => (int) $uid ) );
	myc_bump();
}

/**
 * @api Zoznam členov: pole user_id => rola.
 */
function myc_api_members( $room_id ) {
	global $wpdb;
	$rows = (array) $wpdb->get_results( $wpdb->prepare( 'SELECT user_id, role FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d', (int) $room_id ), ARRAY_A );
	$out  = array();
	foreach ( $rows as $r ) {
		$out[ (int) $r['user_id'] ] = $r['role'];
	}
	return $out;
}

/**
 * @api Pošle správu do miestnosti v mene používateľa (bez kontroly oprávnení a limitov – na systémové správy). Vráti id správy.
 */
function myc_api_post( $room_id, $uid, $text ) {
	global $wpdb;
	$text = trim( (string) $text );
	if ( '' === $text ) {
		return 0;
	}
	$wpdb->insert( myc_t( 'messages' ), array( 'room_id' => (int) $room_id, 'user_id' => (int) $uid, 'guest' => '', 'nick' => '', 'body' => myc_encrypt( $text ), 'created' => time(), 'e2e' => 0, 'exp' => 0, 'reply_to' => 0 ) );
	$id = (int) $wpdb->insert_id;
	if ( $id ) {
		$room = myc_room( (int) $room_id );
		do_action( 'myc_sent', $id, $room, (int) $uid, $text, false, 0, myc_name( (int) $uid ) );
		myc_bump();
	}
	return $id;
}

/**
 * @api Môže používateľ čítať / písať do miestnosti (rovnaké pravidlá ako REST jadra).
 */
function myc_api_can_read( $room_id, $uid ) {
	return myc_can_read( myc_room( (int) $room_id ), (int) $uid );
}
function myc_api_can_write( $room_id, $uid ) {
	$room = myc_room( (int) $room_id );
	return $room && myc_can_read( $room, (int) $uid ) && '' === myc_write_denied( $room, (int) $uid );
}

/* ---------- 1.0.33 (MYC_API 2): hovory cez server LiveKit pre nadstavby ---------- */

/**
 * @api Je server hovorov (LiveKit) nastavený?
 */
function myc_api_lk_on() {
	return function_exists( 'myc_lk_on' ) && myc_lk_on();
}

/**
 * @api Celý názov hovoru nadstavby na serveri: {predpona}-x-{názov}.
 */
function myc_api_lk_room( $name ) {
	return myc_lk_prefix() . '-x-' . preg_replace( '/[^a-z0-9-]/', '', strtolower( (string) $name ) );
}

/**
 * @api Vstupenka do hovoru nadstavby. $args: name (zobrazené meno), publish (bool), sources (pole: camera, microphone,
 * screen_share), subscribe (bool), data (bool), admin (bool – správa hovoru), ttl (s), metadata (pole).
 * Vráti [ url, token, room ] alebo WP_Error.
 */
function myc_api_lk_token( $name, $uid, $args = array() ) {
	if ( ! myc_api_lk_on() ) {
		return new WP_Error( 'myc_voice_off', 'Server hovorov nie je nastavený.', array( 'status' => 503 ) );
	}
	$a     = wp_parse_args( $args, array( 'name' => myc_name( (int) $uid ), 'publish' => true, 'sources' => array(), 'subscribe' => true, 'data' => true, 'admin' => false, 'ttl' => 4 * HOUR_IN_SECONDS, 'metadata' => array() ) );
	$room  = myc_api_lk_room( $name );
	$video = array( 'room' => $room, 'roomJoin' => true, 'canPublish' => (bool) $a['publish'], 'canSubscribe' => (bool) $a['subscribe'], 'canPublishData' => (bool) $a['data'] );
	if ( $a['sources'] ) {
		$video['canPublishSources'] = array_values( (array) $a['sources'] );
	}
	if ( $a['admin'] ) {
		$video['roomAdmin'] = true;
	}
	$tok = myc_lk_jwt( array(
		'sub'      => 'u' . (int) $uid,
		'name'     => (string) $a['name'],
		'exp'      => time() + (int) $a['ttl'],
		'metadata' => wp_json_encode( (array) $a['metadata'] ),
		'video'    => $video,
	) );
	return array( 'url' => MYC_LK_URL, 'token' => $tok, 'room' => $room );
}

/**
 * @api Volanie servera hovorov (RoomService) pre hovor nadstavby, napr. MutePublishedTrack, RemoveParticipant, ListParticipants.
 */
function myc_api_lk( $method, $name, $body = array() ) {
	if ( ! myc_api_lk_on() ) {
		return null;
	}
	return myc_lk_api( $method, array_merge( (array) $body, array( 'room' => myc_api_lk_room( $name ) ) ) );
}
