<?php
/**
 * Zrušenie účtu (1.0.78): z chatu zmizne všetko, čo človek napísal alebo označil.
 * Text správ sa zmaže hneď jedným príkazom, ostane „Správa bola vymazaná“, aby odpovede ostatných nestratili miesto. Prílohy, ankety a pripnutia idú po dávkach.
 * Správy iných ľudí sa nemenia. Kanál zmazaného zakladateľa prevezme najstarší moderátor, inak najstarší člen; prázdny sa vypne.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_ZRUS_DAVKA = 300;

add_action( 'deleted_user', function ( $uid ) {
	global $wpdb;
	$uid = (int) $uid;
	if ( $uid < 1 ) { // správy s číslom 0 sú od hostí
		return;
	}
	$now = time();
	$T   = array_flip( (array) $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $wpdb->prefix . 'myc_' ) . '%' ) ) ); // phpcs:ignore
	$mt  = myc_t( 'messages' );
	if ( ! isset( $T[ $mt ] ) ) {
		return;
	}
	$nove = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( "SELECT id FROM $mt WHERE user_id = %d AND deleted = 0 ORDER BY id DESC LIMIT 100", $uid ) ) ); // phpcs:ignore
	$wpdb->query( $wpdb->prepare( "UPDATE $mt SET body = %s, nick = '', e2e = 0, exp = 0, edited = %d, deleted = IF(deleted > 0, deleted, %d) WHERE user_id = %d", myc_encrypt( '' ), $now, $now, $uid ) ); // phpcs:ignore
	foreach ( $nove as $id ) {
		myc_mark_edit( $id, $now ); // otvorené prehliadače prekreslia najnovšie
	}
	foreach ( array( 'presence' => 'user_id', 'mentions' => 'user_id', 'poll_votes' => 'user_id', 'event_rsvp' => 'user_id' ) as $t => $s ) {
		if ( isset( $T[ myc_t( $t ) ] ) ) {
			$wpdb->delete( myc_t( $t ), array( $s => $uid ), array( '%d' ) );
		}
	}
	if ( isset( $T[ myc_rx_table() ] ) ) {
		$wpdb->delete( myc_rx_table(), array( 'user_id' => $uid ), array( '%d' ) );
	}
	if ( isset( $T[ myc_emoji_table() ] ) ) { // vlastné emoji používajú aj ostatní, ostane bez autora
		$wpdb->update( myc_emoji_table(), array( 'user_id' => 0 ), array( 'user_id' => $uid ), array( '%d' ), array( '%d' ) );
	}
	$wpdb->delete( myc_t( 'reports' ), array( 'author_id' => $uid ), array( '%d' ) );
	$wpdb->update( myc_t( 'reports' ), array( 'user_id' => 0 ), array( 'user_id' => $uid ), array( '%d' ), array( '%d' ) );
	$wpdb->delete( myc_t( 'members' ), array( 'user_id' => $uid ), array( '%d' ) );
	foreach ( (array) $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . " WHERE kind = 'channel' AND owner = %d", $uid ) ) as $rid ) { // phpcs:ignore
		$n = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . " WHERE room_id = %d ORDER BY role = 'mod' DESC, joined, user_id LIMIT 1", $rid ) ); // phpcs:ignore
		$wpdb->update( myc_t( 'rooms' ), $n ? array( 'owner' => $n ) : array( 'owner' => 0, 'active' => 0 ), array( 'id' => (int) $rid ) );
		if ( $n ) {
			$wpdb->update( myc_t( 'members' ), array( 'role' => 'owner' ), array( 'room_id' => (int) $rid, 'user_id' => $n ) );
		}
	}
	myc_bump();
	myc_zrus_davka( $uid, 0 );
}, 20 );

add_action( 'myc_zrus_davka', 'myc_zrus_davka', 10, 2 );
function myc_zrus_davka( $uid, $od ) {
	global $wpdb;
	$ids = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'messages' ) . ' WHERE user_id = %d AND id > %d ORDER BY id LIMIT ' . MYC_ZRUS_DAVKA, (int) $uid, (int) $od ) ) ); // phpcs:ignore
	foreach ( $ids as $id ) {
		do_action( 'myc_msg_deleted', $id ); // prílohy (My Storage), ankety, pripnuté, reakcie, vlákna
	}
	if ( count( $ids ) === MYC_ZRUS_DAVKA ) {
		wp_schedule_single_event( time() + 30, 'myc_zrus_davka', array( (int) $uid, end( $ids ) ) );
	}
}

/** Čo zmizne: zoznam pred zrušením účtu v Môj účet (My Users). */
add_filter( 'my_users_zrusenie', function ( $o ) {
	$o[] = 'Chat: všetky tvoje správy a prílohy vrátane súkromných, reakcie, hlasy v anketách a členstvo v kanáloch';
	return $o;
} );
