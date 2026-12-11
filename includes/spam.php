<?php
/**
 * Filter spamu v súkromných správach (0.39.0). Pri odoslaní sa správa posúdi; ak je to možný spam, rozhovor sa
 * príjemcovi presunie do skupiny Spam (user meta myc_spam) – bez zvuku, notifikácie a e-mailu, kým nepovie
 * „Nie je to spam“. Voľba príjemcu spam: strangers (predvolené, len od neznámych) | all (od všetkých okrem správcu) | off.
 * Pravidlá: odkaz od neznámeho, rovnaký text poslaný 3 a viac ľuďom za 30 minút, 5 a viac @spomenutí.
 * Šifrované správy (e2e) server nevidí, posudzuje len opakovanie.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Je rozhovor pre $uid v Spame? */
function myc_spam_room( $room, $uid ) {
	return 'dm' === $room['kind'] && in_array( (int) $room['id'], myc_ulist( $uid, 'myc_spam' ), true );
}

/** Dôvod, prečo je správa možný spam, alebo ''. */
function myc_spam_reason( $room, $from, $text, $e2e ) {
	$to = myc_dm_other( $room, $from );
	if ( ! $to || user_can( $from, 'manage_options' ) ) {
		return '';
	}
	$mode = (string) ( myc_prefs( $to )['spam'] ?? 'strangers' );
	if ( 'off' === $mode ) {
		return '';
	}
	$stranger = ! in_array( (int) $from, myc_friends( $to ), true ) && ! myc_wrote_in( $room, $to );
	if ( 'strangers' === $mode && ! $stranger ) {
		return '';
	}
	// rovnaký text viacerým ľuďom (aj šifrovaný: porovná sa dĺžka a začiatok, server text nevidí)
	$h    = md5( $e2e ? 'e2e:' . strlen( (string) $text ) : mb_strtolower( preg_replace( '/\s+/u', ' ', trim( (string) $text ) ) ) );
	$k    = 'myc_spamh_' . (int) $from;
	$seen = get_transient( $k );
	$seen = is_array( $seen ) ? $seen : array();
	$seen[ $h ] = array_values( array_unique( array_merge( (array) ( $seen[ $h ] ?? array() ), array( (int) $room['id'] ) ) ) );
	set_transient( $k, array_slice( $seen, -50, null, true ), 30 * MINUTE_IN_SECONDS );
	if ( ! $e2e && mb_strlen( (string) $text ) >= 8 && count( $seen[ $h ] ) >= 3 ) {
		return 'rovnakú správu poslal viacerým ľuďom';
	}
	if ( $e2e ) {
		return '';
	}
	if ( $stranger && preg_match( '#(https?://|www\.)\S+#i', (string) $text ) ) {
		return 'odkaz od človeka, ktorého nepoznáš';
	}
	if ( preg_match_all( '/@\S+/u', (string) $text ) >= 5 ) {
		return 'veľa @spomenutí';
	}
	return '';
}

function myc_wrote_in( $room, $uid ) {
	global $wpdb;
	return (bool) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d AND user_id = %d LIMIT 1', $room['id'], $uid ) ); // phpcs:ignore
}

/** Pri odoslaní súkromnej správy: možný spam presunie príjemcovi rozhovor do Spamu. */
function myc_spam_check( $room, $from, $text, $e2e ) {
	if ( 'dm' !== $room['kind'] || ! $from ) {
		return;
	}
	$why = myc_spam_reason( $room, $from, $text, $e2e );
	if ( '' === $why ) {
		return;
	}
	$to = myc_dm_other( $room, $from );
	$l  = myc_ulist( $to, 'myc_spam' );
	if ( ! in_array( (int) $room['id'], $l, true ) ) {
		$l[] = (int) $room['id'];
		update_user_meta( $to, 'myc_spam', array_slice( $l, -500 ) );
	}
	update_user_meta( $to, 'myc_spam_why_' . (int) $room['id'], $why );
}
