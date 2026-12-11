<?php
/**
 * Pozvánky do chatu e-mailom:
 * - uvítací e-mail novému používateľovi (raz, po registrácii a overení, ak ešte do chatu nenapísal),
 * - ručná pozvánka na e-mail, ktorý u nás ešte nie je registrovaný (posiela správca, s osobnou poznámkou).
 * Odosielateľ info@hedlajner.sk, bez sledovania otvorení, s odhlásením jedným klikom.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_inv_defaults() {
	return array(
		'enabled'  => 1,
		'delay'    => 15,
		'from'     => 'info@hedlajner.sk',
		'from_name' => 'Hedlajner',
		'subj_new' => '{meno}, pozývame ťa do chatu Hedlajner',
		'subj_inv' => '{od} ťa pozýva na Hedlajner a do chatu',
		'lead'     => 'Súkromný moderný chat so šifrovanými rozhovormi a asistentom.',
	);
}

function myc_inv_opt() {
	return array_merge( myc_inv_defaults(), (array) get_option( 'myc_invite', array() ) );
}

/** Čo chat má (do e-mailu) – len funkcie, ktoré naozaj existujú. */
function myc_inv_features() {
	return array(
		array( 'Správy na hedlajner.sk', 'zo Slovenska aj zo sveta, každý deň' ),
		array( 'Miestnosti a kanály v chate', 'debaty o správach aj o všetkom ostatnom' ),
		array( 'Súkromné správy', 'a šifrované rozhovory, ktoré nevidí ani server' ),
		array( 'Hlasové správy, hlasové aj video hovory', 'aj šifrované, aj v skupine' ),
		array( 'Ankety, reakcie, vlákna a pripnuté správy', '' ),
		array( 'Asistent Hedlajner', 'poradí, zhrnie, čo si zmeškal, a odpovie aj hlasom' ),
		array( 'Ako aplikácia v mobile', 'otvor chat a pridaj si ho na plochu' ),
	);
}

/* ------------------------------------------------------------------ Záznam a odhlásenie */

function myc_inv_log_add( $email, $kind, $ok, $by = 0 ) {
	$l    = (array) get_option( 'myc_invite_log', array() );
	$id   = (int) get_option( 'myc_invite_seq', 0 ) + 1;
	update_option( 'myc_invite_seq', $id, false );
	$l[] = array( 'id' => $id, 't' => time(), 'email' => strtolower( $email ), 'kind' => $kind, 'ok' => $ok ? 1 : 0, 'by' => (int) $by );
	update_option( 'myc_invite_log', array_slice( $l, -500 ), false );
	return $id;
}

function myc_inv_hash( $email ) {
	return hash_hmac( 'sha256', strtolower( trim( $email ) ), wp_salt( 'auth' ) );
}

function myc_inv_blocked( $email ) {
	return in_array( myc_inv_hash( $email ), (array) get_option( 'myc_invite_block', array() ), true );
}

function myc_inv_unsub_url( $log_id ) {
	return add_query_arg( array( 'myc_unsub' => (int) $log_id, 't' => substr( hash_hmac( 'sha256', 'unsub' . (int) $log_id, wp_salt( 'auth' ) ), 0, 24 ) ), home_url( '/' ) );
}

add_action( 'init', function () {
	if ( empty( $_GET['myc_unsub'] ) || empty( $_GET['t'] ) ) { // phpcs:ignore
		return;
	}
	$id = (int) $_GET['myc_unsub']; // phpcs:ignore
	$t  = sanitize_text_field( wp_unslash( $_GET['t'] ) ); // phpcs:ignore
	if ( ! hash_equals( substr( hash_hmac( 'sha256', 'unsub' . $id, wp_salt( 'auth' ) ), 0, 24 ), $t ) ) {
		wp_die( 'Odkaz na odhlásenie je neplatný.', 'Hedlajner', array( 'response' => 400 ) );
	}
	foreach ( (array) get_option( 'myc_invite_log', array() ) as $r ) {
		if ( (int) $r['id'] === $id ) {
			$b   = (array) get_option( 'myc_invite_block', array() );
			$b[] = myc_inv_hash( $r['email'] );
			update_option( 'myc_invite_block', array_values( array_unique( $b ) ), false );
			$u = get_user_by( 'email', $r['email'] );
			if ( $u ) {
				update_user_meta( $u->ID, 'myc_invite_off', 1 );
			}
		}
	}
	wp_die( 'Hotovo – pozvánky do chatu Hedlajner ti už nebudeme posielať.', 'Hedlajner', array( 'response' => 200 ) );
} );

/* ------------------------------------------------------------------ E-mail */

/**
 * HTML pozvánky. $a: kind (new|invite), name, from (kto pozýva), note, url, cta, unsub.
 */
function myc_inv_html( $a ) {
	$o    = myc_inv_opt();
	$acc  = '#e5243b';
	$hi   = 'Ahoj' . ( '' !== trim( (string) $a['name'] ) ? ' ' . $a['name'] : '' ) . ',';
	$intro = 'new' === $a['kind']
		? 'vitaj na Hedlajner! Okrem správ na hedlajner.sk ťa pozývame aj do nášho chatu na chat.hedlajner.sk.'
		: $a['from'] . ' ťa pozýva na Hedlajner – slovenský spravodajský web hedlajner.sk a jeho chat chat.hedlajner.sk.';
	$f = '';
	foreach ( myc_inv_features() as $x ) {
		$f .= '<tr><td style="padding:6px 0;vertical-align:top;width:22px;color:' . $acc . ';font-size:16px;line-height:22px">●</td><td style="padding:6px 0;font-size:15px;line-height:22px;color:#e8e8ea"><strong>' . esc_html( $x[0] ) . '</strong>' . ( $x[1] ? '<span style="color:#a1a1aa"> – ' . esc_html( $x[1] ) . '</span>' : '' ) . '</td></tr>';
	}
	$note = '' !== trim( (string) $a['note'] )
		? '<tr><td style="padding:0 32px 8px"><div style="border-radius:12px;background:#1f1f23;padding:14px 16px;font-size:15px;line-height:22px;color:#e8e8ea;font-style:italic">„' . nl2br( esc_html( $a['note'] ) ) . '“<div style="font-style:normal;color:#a1a1aa;font-size:13px;margin-top:6px">— ' . esc_html( $a['from'] ) . '</div></div></td></tr>'
		: '';
	$why = 'new' === $a['kind']
		? 'Tento e-mail ti prišiel raz, pretože si sa zaregistroval na hedlajner.sk.'
		: 'Tento e-mail ti poslal ' . esc_html( $a['from'] ) . ' cez hedlajner.sk. Bez tvojho súhlasu ti nič ďalšie posielať nebudeme.';
	return '<!doctype html><html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>Chat Hedlajner</title></head>'
		. '<body style="margin:0;padding:0;background:#0b0b0d;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif">'
		. '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0d"><tr><td align="center" style="padding:24px 12px">'
		. '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141417;border:1px solid #2a2a30;border-radius:18px">'
		. '<tr><td style="padding:28px 32px 6px"><div style="font-size:13px;letter-spacing:3px;font-weight:800;color:' . $acc . '">HEDLAJNER</div><div style="font-size:26px;line-height:32px;font-weight:800;color:#ffffff;margin-top:6px">Hedlajner – správy a chat</div><div style="font-size:16px;line-height:24px;color:#d4d4d8;margin-top:6px">' . esc_html( $o['lead'] ) . '</div></td></tr>'
		. '<tr><td style="padding:18px 32px 8px;font-size:16px;line-height:24px;color:#e8e8ea">' . esc_html( $hi ) . '<br>' . esc_html( $intro ) . '</td></tr>'
		. $note
		. '<tr><td style="padding:6px 32px 4px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">' . $f . '</table></td></tr>'
		. '<tr><td align="center" style="padding:22px 32px 8px"><a href="' . esc_url( $a['url'] ) . '" style="display:inline-block;background:' . $acc . ';color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;line-height:20px;padding:14px 28px;border-radius:12px">' . esc_html( $a['cta'] ) . '</a></td></tr>'
		. '<tr><td align="center" style="padding:0 32px 22px;font-size:14px;line-height:22px;color:#a1a1aa">Chat: <a href="' . esc_url( myc_app_url() ) . '" style="color:#5fd3e6">' . esc_html( preg_replace( '#^https?://#', '', untrailingslashit( myc_app_url() ) ) ) . '</a> · Správy: <a href="' . esc_url( home_url( '/' ) ) . '" style="color:#5fd3e6">' . esc_html( preg_replace( '#^https?://#', '', untrailingslashit( home_url( '/' ) ) ) ) . '</a></td></tr>'
		. ( function_exists( 'myc_welcome_url' ) ? '<tr><td align="center" style="padding:0 32px 18px;font-size:13px;line-height:20px;color:#a1a1aa">Viac o Hedlajner a chate: <a href="' . esc_url( myc_welcome_url() ) . '" style="color:#5fd3e6">' . esc_html( preg_replace( '#^https?://#', '', myc_welcome_url() ) ) . '</a></td></tr>' : '' )
		. '<tr><td style="padding:16px 32px 24px;border-top:1px solid #2a2a30;font-size:12px;line-height:18px;color:#8b8b93">' . $why . ' <a href="' . esc_url( $a['unsub'] ) . '" style="color:#a1a1aa">Odhlásiť sa z pozvánok</a> · <a href="' . esc_url( home_url( '/zasady-ochrany-osobnych-udajov/' ) ) . '" style="color:#a1a1aa">Ochrana osobných údajov</a>.<br>Aveyona, s. r. o., prevádzkovateľ hedlajner.sk</td></tr>'
		. '</table></td></tr></table></body></html>';
}

function myc_inv_text( $a ) {
	$o = myc_inv_opt();
	$t = 'Ahoj' . ( '' !== trim( (string) $a['name'] ) ? ' ' . $a['name'] : '' ) . ",\n\n"
		. ( 'new' === $a['kind'] ? 'vitaj na Hedlajner! Okrem správ na hedlajner.sk ťa pozývame aj do nášho chatu na chat.hedlajner.sk.' : $a['from'] . ' ťa pozýva na Hedlajner – slovenský spravodajský web hedlajner.sk a jeho chat chat.hedlajner.sk.' ) . "\n"
		. $o['lead'] . "\n\n";
	if ( '' !== trim( (string) $a['note'] ) ) {
		$t .= '„' . $a['note'] . '“ — ' . $a['from'] . "\n\n";
	}
	foreach ( myc_inv_features() as $x ) {
		$t .= '- ' . $x[0] . ( $x[1] ? ' – ' . $x[1] : '' ) . "\n";
	}
	return $t . "\n" . $a['cta'] . ': ' . $a['url'] . "\nChat: " . myc_app_url() . "\nSprávy: " . home_url( '/' ) . "\n\nOdhlásiť sa z pozvánok: " . $a['unsub'] . "\nOchrana osobných údajov: " . home_url( '/zasady-ochrany-osobnych-udajov/' ) . "\nAveyona, s. r. o., prevádzkovateľ hedlajner.sk\n";
}

/** Odošle pozvánku. $a ako pri myc_inv_html bez url/cta/unsub. Vráti true / WP_Error. */
function myc_inv_send( $to, $a, $by = 0, $log = true ) {
	$o      = myc_inv_opt();
	$a      = array_merge( array( 'kind' => 'new', 'name' => '', 'from' => '', 'note' => '' ), $a );
	$log_id = $log ? myc_inv_log_add( $to, $a['kind'], false, $by ) : 0;
	if ( 'new' === $a['kind'] ) {
		$a['url'] = myc_app_url();
		$a['cta'] = 'Otvoriť chat';
	} else {
		$a['url'] = function_exists( 'my_users_login_page_url' ) ? my_users_login_page_url( array( 'tab' => 'register', 'redirect_to' => rawurlencode( myc_app_url() ) ) ) : wp_registration_url();
		$a['cta'] = 'Zaregistrovať sa a otvoriť chat';
	}
	$a['unsub'] = $log_id ? myc_inv_unsub_url( $log_id ) : home_url( '/' );
	$subj       = 'new' === $a['kind'] ? $o['subj_new'] : $o['subj_inv'];
	if ( '' === trim( $a['name'] ) ) {
		$subj = preg_replace( '/\{meno\}[,\s]*/u', '', $subj );
	}
	$subj = trim( str_replace( array( '{meno}', '{od}' ), array( $a['name'], $a['from'] ), $subj ) );
	$subj = mb_strtoupper( mb_substr( $subj, 0, 1 ) ) . mb_substr( $subj, 1 );
	$html       = myc_inv_html( $a );
	$alt        = myc_inv_text( $a );
	$from       = is_email( $o['from'] ) ? $o['from'] : get_option( 'admin_email' );
	$f1 = function () use ( $from ) {
		return $from;
	};
	$f2 = function () use ( $o ) {
		return $o['from_name'];
	};
	$f3 = function ( $m ) use ( $alt, $from ) {
		$m->AltBody = $alt;
		$m->Sender  = $from;
	};
	add_filter( 'wp_mail_from', $f1, 99 );
	add_filter( 'wp_mail_from_name', $f2, 99 );
	add_action( 'phpmailer_init', $f3, 99 );
	$ok = wp_mail( $to, $subj, $html, array( 'Content-Type: text/html; charset=UTF-8', 'Reply-To: ' . $o['from_name'] . ' <' . $from . '>' ) );
	remove_filter( 'wp_mail_from', $f1, 99 );
	remove_filter( 'wp_mail_from_name', $f2, 99 );
	remove_action( 'phpmailer_init', $f3, 99 );
	if ( $log_id ) {
		$l = (array) get_option( 'myc_invite_log', array() );
		foreach ( $l as &$r ) {
			if ( (int) $r['id'] === $log_id ) {
				$r['ok'] = $ok ? 1 : 0;
			}
		}
		unset( $r );
		update_option( 'myc_invite_log', $l, false );
	}
	return $ok ? true : new WP_Error( 'mail', 'E-mail sa nepodarilo odoslať.' );
}

/* ------------------------------------------------------------------ Uvítanie nových */

add_action( 'user_register', function ( $uid ) {
	$o = myc_inv_opt();
	if ( ! empty( $o['enabled'] ) ) {
		wp_schedule_single_event( time() + max( 1, (int) $o['delay'] ) * MINUTE_IN_SECONDS, 'myc_invite_new', array( (int) $uid, 0 ) );
	}
} );

add_action( 'myc_invite_new', function ( $uid, $tries = 0 ) {
	global $wpdb;
	$o = myc_inv_opt();
	$u = get_userdata( (int) $uid );
	if ( empty( $o['enabled'] ) || ! $u || get_user_meta( $u->ID, 'myc_invite_sent', true ) || get_user_meta( $u->ID, 'myc_invite_off', true ) || myc_inv_blocked( $u->user_email ) || ! is_email( $u->user_email ) ) {
		return;
	}
	// čakáme na aktiváciu a overenie e-mailu (najviac 14 dní)
	$p  = function_exists( 'my_users_get_profile' ) ? my_users_get_profile( $u->ID ) : null;
	$ok = ! $p || ( 'active' === ( $p['status'] ?? 'active' ) && ( 'email' !== ( $p['registered_via'] ?? '' ) || ! empty( $p['email_verified_at'] ) ) );
	if ( ! $ok ) {
		if ( $tries < 336 ) {
			wp_schedule_single_event( time() + HOUR_IN_SECONDS, 'myc_invite_new', array( $u->ID, $tries + 1 ) );
		}
		return;
	}
	update_user_meta( $u->ID, 'myc_invite_sent', time() );
	if ( (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'messages' ) . ' WHERE user_id = %d', $u->ID ) ) > 0 ) {
		return; // do chatu už píše
	}
	myc_inv_send( $u->user_email, array( 'kind' => 'new', 'name' => $u->first_name ? $u->first_name : $u->display_name ) );
}, 10, 2 );

/* ------------------------------------------------------------------ Administrácia */

add_action( 'admin_menu', function () {
	add_submenu_page( 'my-chat', 'My Chat: Pozvánky', 'Pozvánky e-mailom', 'manage_options', 'my-chat-invite', 'myc_admin_invite' );
}, 11 );

/** Formulár ručnej pozvánky (stránka Pozvánky e-mailom aj Nastavenia). $back = stránka, kam sa vrátiť. */
function myc_inv_form( $back ) {
	$me = wp_get_current_user();
	echo '<h2 id="pozvat">Pozvať niekoho do chatu e-mailom</h2><p>Pre človeka, ktorý u nás ešte nemá účet. Dostane pozvánku na hedlajner.sk a do chatu chat.hedlajner.sk (súkromný moderný chat so šifrovanými rozhovormi a asistentom) s tlačidlom <em>Zaregistrovať sa a otvoriť chat</em>. Na tú istú adresu najviac raz za 30 dní; kto sa odhlási, ďalšiu nedostane. Pozývacia stránka na zdieľanie (napr. na sociálnych sieťach): <a href="' . esc_url( myc_welcome_url() ) . '" target="_blank">' . esc_html( preg_replace( '#^https?://#', '', myc_welcome_url() ) ) . '</a>. Text e-mailu a odosielateľa nastavíš v <a href="' . esc_url( admin_url( 'admin.php?page=my-chat-invite' ) ) . '">Pozvánky e-mailom</a>.</p>';
	echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '">';
	wp_nonce_field( 'myc_invite_send' );
	echo '<input type="hidden" name="action" value="myc_invite_send"><input type="hidden" name="back" value="' . esc_attr( $back ) . '"><table class="form-table"><tbody>';
	echo '<tr><th><label for="myc-inv-email">E-mail</label></th><td><input type="email" id="myc-inv-email" name="email" class="regular-text" required></td></tr>';
	echo '<tr><th><label for="myc-inv-name">Meno</label></th><td><input type="text" id="myc-inv-name" name="name" class="regular-text" maxlength="60"><p class="description">Nepovinné – v e-maile bude „Ahoj Meno,“.</p></td></tr>';
	echo '<tr><th><label for="myc-inv-note">Osobná poznámka</label></th><td><textarea id="myc-inv-note" name="note" rows="3" class="large-text" style="max-width:640px" maxlength="500" placeholder="Napr. Ahoj, pridaj sa k nám na Hedlajner – sú tam správy aj chat."></textarea><p class="description">Nepovinné – zobrazí sa v e-maile ako tvoj odkaz s podpisom.</p></td></tr>';
	echo '<tr><th><label for="myc-inv-from">Pozýva</label></th><td><input type="text" id="myc-inv-from" name="from" class="regular-text" maxlength="60" value="' . esc_attr( trim( $me->first_name . ' ' . $me->last_name ) ? trim( $me->first_name . ' ' . $me->last_name ) : $me->display_name ) . '"></td></tr>';
	echo '</tbody></table>';
	submit_button( 'Poslať pozvánku', 'primary', 'submit', false );
	echo ' <button class="button" name="preview" value="1" formtarget="_blank">Náhľad</button></form>';
}

function myc_admin_invite() {
	$o   = myc_inv_opt();
	$me  = wp_get_current_user();
	$msg = isset( $_GET['myc_msg'] ) ? sanitize_text_field( wp_unslash( $_GET['myc_msg'] ) ) : ''; // phpcs:ignore
	$err = ! empty( $_GET['myc_err'] ); // phpcs:ignore
	$act = esc_url( admin_url( 'admin-post.php' ) );
	echo '<div class="wrap"><h1>Pozvánky do chatu e-mailom</h1>';
	if ( $msg ) {
		echo '<div class="notice notice-' . ( $err ? 'error' : 'success' ) . '"><p>' . esc_html( $msg ) . '</p></div>';
	}
	// ručná pozvánka
	myc_inv_form( 'my-chat-invite' );

	// uvítanie nových
	echo '<h2 style="margin-top:32px">Uvítací e-mail pre nových</h2><form method="post" action="' . $act . '">';
	wp_nonce_field( 'myc_invite_opts' );
	echo '<input type="hidden" name="action" value="myc_invite_opts"><table class="form-table"><tbody>';
	echo '<tr><th>Zapnuté</th><td><label><input type="checkbox" name="enabled" value="1"' . checked( ! empty( $o['enabled'] ), true, false ) . '> Novému používateľovi po registrácii (a po aktivácii a overení e-mailu) poslať raz pozvánku do chatu, ak ešte do chatu nenapísal</label></td></tr>';
	echo '<tr><th><label for="myc-inv-delay">Oneskorenie</label></th><td><input type="number" id="myc-inv-delay" name="delay" min="1" max="1440" value="' . (int) $o['delay'] . '" style="width:90px"> minút po registrácii</td></tr>';
	echo '<tr><th><label for="myc-inv-lead">Hlavná veta</label></th><td><input type="text" id="myc-inv-lead" name="lead" class="large-text" style="max-width:640px" maxlength="160" value="' . esc_attr( $o['lead'] ) . '"></td></tr>';
	echo '<tr><th><label for="myc-inv-sn">Predmet (noví)</label></th><td><input type="text" id="myc-inv-sn" name="subj_new" class="large-text" style="max-width:640px" maxlength="120" value="' . esc_attr( $o['subj_new'] ) . '"><p class="description">{meno} = meno používateľa</p></td></tr>';
	echo '<tr><th><label for="myc-inv-si">Predmet (pozvánka)</label></th><td><input type="text" id="myc-inv-si" name="subj_inv" class="large-text" style="max-width:640px" maxlength="120" value="' . esc_attr( $o['subj_inv'] ) . '"><p class="description">{od} = kto pozýva, {meno} = meno pozvaného</p></td></tr>';
	echo '<tr><th><label for="myc-inv-from2">Odosielateľ</label></th><td><input type="email" id="myc-inv-from2" name="from" class="regular-text" value="' . esc_attr( $o['from'] ) . '"> <input type="text" name="from_name" class="regular-text" style="max-width:200px" value="' . esc_attr( $o['from_name'] ) . '" aria-label="Meno odosielateľa"></td></tr>';
	echo '</tbody></table>';
	submit_button( 'Uložiť', 'primary', 'submit', false );
	echo ' <button class="button" name="test" value="new">Poslať skúšku uvítania na ' . esc_html( $me->user_email ) . '</button>';
	echo ' <button class="button" name="test" value="invite">Poslať skúšku pozvánky na ' . esc_html( $me->user_email ) . '</button></form>';
	echo '<h3>Náhľad uvítacieho e-mailu</h3><iframe title="Náhľad uvítacieho e-mailu" style="width:100%;max-width:640px;height:760px;border:1px solid #c3c4c7;border-radius:6px;background:#0b0b0d" srcdoc="' . esc_attr( myc_inv_html( array( 'kind' => 'new', 'name' => 'Janka', 'from' => '', 'note' => '', 'url' => myc_app_url(), 'cta' => 'Otvoriť chat', 'unsub' => home_url( '/' ) ) ) ) . '"></iframe>';

	// záznam
	$log = array_reverse( (array) get_option( 'myc_invite_log', array() ) );
	echo '<h2 style="margin-top:32px">Odoslané</h2>';
	if ( ! $log ) {
		echo '<p>Zatiaľ nič.</p>';
	} else {
		echo '<table class="widefat striped" style="max-width:900px"><thead><tr><th>Kedy</th><th>E-mail</th><th>Druh</th><th>Poslal</th><th>Stav</th></tr></thead><tbody>';
		foreach ( array_slice( $log, 0, 100 ) as $r ) {
			echo '<tr><td>' . esc_html( wp_date( 'j. n. Y H:i', (int) $r['t'] ) ) . '</td><td>' . esc_html( $r['email'] ) . '</td><td>' . ( 'new' === $r['kind'] ? 'uvítanie' : ( 'test' === $r['kind'] ? 'skúška' : 'pozvánka' ) ) . '</td><td>' . esc_html( $r['by'] ? myc_name( (int) $r['by'] ) : 'automaticky' ) . '</td><td>' . ( $r['ok'] ? '✓ odoslané' : '✗ chyba' ) . ( myc_inv_blocked( $r['email'] ) ? ' · odhlásený' : '' ) . '</td></tr>';
		}
		echo '</tbody></table>';
	}
	echo '</div>';
}

function myc_inv_back( $msg, $err = false ) {
	$back = isset( $_POST['back'] ) && 'my-chat-settings' === $_POST['back'] ? 'my-chat-settings' : 'my-chat-invite'; // phpcs:ignore
	wp_safe_redirect( add_query_arg( array( 'page' => $back, 'myc_msg' => rawurlencode( $msg ), 'myc_err' => $err ? 1 : 0 ), admin_url( 'admin.php' ) ) . ( 'my-chat-settings' === $back ? '#pozvat' : '' ) );
	exit;
}

add_action( 'admin_post_myc_invite_send', function () {
	if ( ! current_user_can( 'manage_options' ) || ! check_admin_referer( 'myc_invite_send' ) ) {
		wp_die( 'Prístup zamietnutý.' );
	}
	$p     = wp_unslash( $_POST ); // phpcs:ignore
	$email = sanitize_email( (string) ( $p['email'] ?? '' ) );
	$a     = array(
		'kind' => 'invite',
		'name' => mb_substr( sanitize_text_field( (string) ( $p['name'] ?? '' ) ), 0, 60 ),
		'from' => mb_substr( sanitize_text_field( (string) ( $p['from'] ?? '' ) ), 0, 60 ),
		'note' => mb_substr( sanitize_textarea_field( (string) ( $p['note'] ?? '' ) ), 0, 500 ),
	);
	if ( '' === $a['from'] ) {
		$a['from'] = wp_get_current_user()->display_name;
	}
	if ( ! empty( $p['preview'] ) ) {
		echo myc_inv_html( $a + array( 'url' => myc_app_url(), 'cta' => 'Zaregistrovať sa a otvoriť chat', 'unsub' => home_url( '/' ) ) ); // phpcs:ignore
		exit;
	}
	if ( ! is_email( $email ) ) {
		myc_inv_back( 'Zadaj platný e-mail.', true );
	}
	if ( email_exists( $email ) ) {
		myc_inv_back( 'Na tento e-mail už je u nás účet – pozvánku netreba.', true );
	}
	if ( myc_inv_blocked( $email ) ) {
		myc_inv_back( 'Tento e-mail sa z pozvánok odhlásil, pozvánku mu neposielame.', true );
	}
	$today = 0;
	foreach ( (array) get_option( 'myc_invite_log', array() ) as $r ) {
		if ( 'invite' === $r['kind'] && $r['email'] === strtolower( $email ) && (int) $r['t'] > time() - 30 * DAY_IN_SECONDS ) {
			myc_inv_back( 'Na tento e-mail už odišla pozvánka ' . wp_date( 'j. n. Y', (int) $r['t'] ) . '. Ďalšia sa dá poslať po 30 dňoch.', true );
		}
		if ( 'invite' === $r['kind'] && (int) $r['t'] > time() - DAY_IN_SECONDS ) {
			++$today;
		}
	}
	if ( $today >= 20 ) {
		myc_inv_back( 'Dnes už odišlo 20 pozvánok – viac sa naraz neposiela, aby pošta nevyzerala ako spam.', true );
	}
	$r = myc_inv_send( $email, $a, get_current_user_id() );
	myc_inv_back( is_wp_error( $r ) ? $r->get_error_message() : 'Pozvánka odišla na ' . $email . '.', is_wp_error( $r ) );
} );

add_action( 'admin_post_myc_invite_opts', function () {
	if ( ! current_user_can( 'manage_options' ) || ! check_admin_referer( 'myc_invite_opts' ) ) {
		wp_die( 'Prístup zamietnutý.' );
	}
	$p = wp_unslash( $_POST ); // phpcs:ignore
	$d = myc_inv_defaults();
	update_option( 'myc_invite', array(
		'enabled'   => empty( $p['enabled'] ) ? 0 : 1,
		'delay'     => max( 1, min( 1440, (int) ( $p['delay'] ?? 15 ) ) ),
		'from'      => is_email( $p['from'] ?? '' ) ? sanitize_email( $p['from'] ) : $d['from'],
		'from_name' => sanitize_text_field( (string) ( $p['from_name'] ?? '' ) ) ?: $d['from_name'],
		'lead'      => mb_substr( sanitize_text_field( (string) ( $p['lead'] ?? '' ) ), 0, 160 ) ?: $d['lead'],
		'subj_new'  => mb_substr( sanitize_text_field( (string) ( $p['subj_new'] ?? '' ) ), 0, 120 ) ?: $d['subj_new'],
		'subj_inv'  => mb_substr( sanitize_text_field( (string) ( $p['subj_inv'] ?? '' ) ), 0, 120 ) ?: $d['subj_inv'],
	), false );
	if ( ! empty( $p['test'] ) ) {
		$me = wp_get_current_user();
		$k  = 'invite' === $p['test'] ? 'invite' : 'new';
		$r  = myc_inv_send( $me->user_email, array( 'kind' => $k, 'name' => $me->first_name ? $me->first_name : $me->display_name, 'from' => $me->display_name, 'note' => 'invite' === $k ? 'Skúška osobnej poznámky v pozvánke.' : '' ), $me->ID, false );
		myc_inv_log_add( $me->user_email, 'test', ! is_wp_error( $r ), $me->ID );
		myc_inv_back( is_wp_error( $r ) ? $r->get_error_message() : 'Uložené a skúška odišla na ' . $me->user_email . '.', is_wp_error( $r ) );
	}
	myc_inv_back( 'Uložené.' );
} );
