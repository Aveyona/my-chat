<?php
/**
 * My Chat: nastavenia a môj účet (ozubené koliesko v Moje chaty).
 * Uložené pri používateľovi (user_meta myc_prefs, prezývka aj v myc_nick na rýchle hľadanie):
 * meno v chate, fotka (iniciály, fotka účtu alebo vlastná nahratá), stav (online, preč, nerušiť, neviditeľný) a text stavu,
 * písmo a farba mojich správ (vidia ich všetci), veľkosť písma (len pre mňa), zvuk, upozornenia, kto mi môže písať súkromne.
 * REST: GET/POST prefs, POST avatar (nahratie fotky), DELETE avatar.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_pref_fonts() {
	return array(
		'system' => array( 'Bežné', 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' ),
		'serif'  => array( 'Pätkové', 'Georgia, "Times New Roman", serif' ),
		'round'  => array( 'Zaoblené', 'ui-rounded, "SF Pro Rounded", "Segoe UI Rounded", "Arial Rounded MT Bold", "Trebuchet MS", sans-serif' ),
		'mono'   => array( 'Strojové', 'ui-monospace, Menlo, Consolas, monospace' ),
		'hand'   => array( 'Ručné', '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive' ),
	);
}

/** Farby textu mojich správ (čitateľné na tmavom pozadí); prázdne = predvolená. */
function myc_pref_colors() {
	return array( '', '#ff6b6b', '#ffa94d', '#ffe066', '#a9e34b', '#63e6be', '#4dabf7', '#9775fa', '#f783ac', '#ced4da' );
}

function myc_pref_statuses() {
	return array(
		'online'    => 'Online',
		'away'      => 'Som preč',
		'dnd'       => 'Nerušiť',
		'invisible' => 'Neviditeľný',
	);
}

/** Zvuky správ, ktoré si používateľ vyberie (vytvárajú sa v prehliadači). */
function myc_pref_sounds() {
	$o = array( 'site' => 'Podľa webu' );
	foreach ( function_exists( 'myc_synth_defs' ) ? myc_synth_defs() : array() as $k => $d ) {
		$o[ $k ] = $d[0];
	}
	return $o + array( 'ding' => 'Cink', 'pop' => 'Bublina', 'none' => 'Bez zvuku' );
}

/** Pás navrchu profilu: kľúč => [názov, CSS pozadie]. */
function myc_pref_banners() {
	return array(
		''       => array( 'Podľa farby mena', '' ),
		'ruby'   => array( 'Rubín', 'linear-gradient(135deg,#7f1d1d,#e11d48 55%,#fb7185)' ),
		'sunset' => array( 'Západ slnka', 'linear-gradient(135deg,#9a3412,#f97316 50%,#facc15)' ),
		'forest' => array( 'Les', 'linear-gradient(135deg,#14532d,#16a34a 55%,#86efac)' ),
		'ocean'  => array( 'Oceán', 'linear-gradient(135deg,#0c4a6e,#0284c7 55%,#67e8f9)' ),
		'night'  => array( 'Noc', 'linear-gradient(135deg,#0f172a,#312e81 55%,#7c3aed)' ),
		'candy'  => array( 'Cukrovinka', 'linear-gradient(135deg,#be185d,#ec4899 50%,#c4b5fd)' ),
		'tatry'  => array( 'Tatry', 'linear-gradient(160deg,#1e293b,#475569 45%,#e2e8f0)' ),
		'gold'   => array( 'Zlato', 'linear-gradient(135deg,#713f12,#ca8a04 55%,#fde68a)' ),
		'snooker' => array( 'Snooker', 'radial-gradient(circle at 30% 120%,#22c55e,#166534 60%,#052e16)' ),
	);
}

/** Záujmy v profile: kľúč => štítok so smajlíkom. */
function myc_pref_tags() {
	return array(
		'sport' => '⚽ Šport', 'snooker' => '🎱 Snooker', 'hry' => '🎮 Hry', 'hudba' => '🎵 Hudba', 'filmy' => '🎬 Filmy a seriály',
		'knihy' => '📚 Knihy', 'tech' => '💻 Technika', 'auta' => '🚗 Autá', 'priroda' => '🌲 Príroda', 'cestovanie' => '✈️ Cestovanie',
		'varenie' => '🍳 Varenie', 'zvierata' => '🐾 Zvieratá', 'foto' => '📷 Fotografia', 'politika' => '🏛 Politika', 'veda' => '🔬 Veda',
		'umenie' => '🎨 Umenie', 'fitness' => '💪 Fitness', 'humor' => '😂 Humor',
	);
}

function myc_pref_defaults() {
	return array(
		'nick'   => '',          // meno v chate (prázdne = meno z účtu)
		'av'     => 'initials',  // initials | account | upload
		'avurl'  => '',          // nahratá fotka
		'status' => 'online',
		'stext'  => '',          // text stavu, napr. „Hrám snooker“
		'bio'    => '',          // profil: o mne (do 190 znakov)
		'city'   => '',          // profil: mesto alebo kraj
		'tags'   => array(),     // profil: záujmy (myc_pref_tags)
		'banner' => '',          // profil: pás navrchu (myc_pref_banners)
		'prof_vis'    => 'all', // kto vidí môj profil: all | users | friends
		'show_seen'   => 1,     // ukazovať, kedy som bol naposledy v chate
		'show_common' => 1,     // ukazovať spoločných priateľov
		'friend_req'  => 'all', // kto si ma môže pridať medzi priateľov: all | fof | none
		'wt_beep'     => 1,     // vysielačka: pípnutie na začiatku a konci vysielania
		'show_act'    => 0,     // záložka Aktivita v profile (predvolene vypnutá)
		'mview'       => 'def',  // zobrazenie správ len pre mňa: def (písmo a farba odosielateľa) | own (vždy moje mfont a mcolor)
		'mfont'       => 'system',
		'mcolor'      => '',     // '' = podľa témy
		'bg'          => 'day',  // pozadie aplikácie: day (obrázok dňa) | own (vlastný obrázok) | grad (gradient z jednej farby)
		'bgurl'       => '',     // nahraté vlastné pozadie
		'bgcol'       => '#3b6fd8', // farba gradientu
		'theme'       => 'dark', // vzhľad len pre mňa: dark | black | light | auto
		'density'     => 'normal', // cozy | normal | compact
		'gap'         => 6,      // medzera medzi správami v px (0–24)
		'link_pv'     => 1,      // náhľady odkazov
		'quiet'       => 0,      // tichý režim v čase quiet_from – quiet_to (bez zvukov a notifikácií, hovor zvoní)
		'quiet_from'  => '22:00',
		'quiet_to'    => '07:00',
		'rx_notify'   => 'dm',   // upozornenie na reakcie na moje správy: off | dm | all
		'friend_on'   => 0,      // upozorniť, keď príde priateľ
		'smile_conv'  => 1,      // :) na 🙂 pri odoslaní
		'emo_size'    => 'm',    // veľkosť smajlíkov v správach (len pre mňa)
		'emo_font'    => 'noto', // 1.0.0: vzhľad smajlíkov – noto (rovnaký všade, aj vlajky na Windows) alebo system
		'emo_tone'    => '',     // 1.0.0: odtieň pleti pre ruky a ľudí (prázdne = žltý)
		'quick_rx'    => array(), // 8 rýchlych reakcií (prázdne = predvolené)
		'enter_send'  => 1,      // Enter odošle (0 = nový riadok, Ctrl+Enter odošle)
		'ttl_def'     => 0,      // predvolený časovač mojich správ (s)
		'spell'       => 1,      // kontrola pravopisu v poli správy
		'push_delay'  => 0,
		'art'         => 0,      // 1.0.42: notifikácia o novom článku na webe
		'art_cats'    => array(), // rubriky pre notifikácie o článkoch (prázdne = všetky)
		'a11y_motion' => 'auto', // prístupnosť: animácie auto | reduce | full
		'a11y_hc'     => 0,      // vyšší kontrast
		'a11y_big'    => 0,      // väčšie tlačidlá
		'a11y_ul'     => 0,      // podčiarknuté odkazy
		'a11y_names'  => 0,      // meno pri každej správe
		'img_hide'    => 'off',  // skryť obrázky (rozmazané, klik ukáže): off | strangers | all
		'st_until'    => 0,      // stav sa vráti na Online o tomto čase (0 = nevracať)      // mobil až keď nie som pri počítači: 0 | 1 | 5 | 10 minút (pošle sa, len ak správu medzitým neprečítam)
		'font'   => 'system',
		'color'  => '',
		'size'   => 'm',         // s | m | l (len pre mňa)
		'sound'  => 1,           // zvuky zapnuté (hlavný vypínač)
		'snd_pm'   => 'site',     // zvuk súkromnej správy (myc_pref_sounds)
		'snd_room' => 'site',     // zvuk správy v kanáli alebo miestnosti so zapnutým zvončekom
		'call_mic' => 1, // hovor: mikrofón pri pripojení zapnutý (pamätá sa pri účte)
		'call_snd' => 1, // hovor: zvuk ostatných zapnutý
		'scr_q'    => 'text', // zdieľanie obrazovky: text, s30, s60, max, eco
		'call_ns'  => 1, // potlačenie šumu
		'call_ec'  => 1, // potlačenie ozveny
		'call_agc' => 1, // automatická hlasitosť mikrofónu
		'call_ptt' => 0, // stlač a hovor (kláves sa pamätá v prehliadači)
		'cam_prev' => 1, // náhľad kamery pred zapnutím
		'snd_vol'  => 100, // hlasitosť zvukov chatu 0–100
		'snd_mute' => 1, // zvuk pri stlmení a zapnutí mikrofónu
		'snd_join' => 1, // zvuk pri príchode a odchode z hovoru
		'bells'    => array(),    // miestnosti a kanály so zapnutými upozorneniami (id), predvolene žiadne
		'mutes'    => array(),    // stlmené verejné miestnosti (kanály a rozhovory majú stlmenie pri členstve)
		'favs'     => array(),    // obľúbené miestnosti navrchu zoznamu (0.83.0, sprievodca)
		'notify' => 1,           // upozornenie prehliadača, keď je karta skrytá (1.0.24: predvolene zapnuté)
		'pm'     => 'all',       // kto mi môže písať súkromne: all | users | none
		'mail_friend' => 1,      // e-mail, keď si ma niekto pridá medzi priateľov
		'mail_pm'     => 1,      // e-mail o novej súkromnej správe, keď nie som online (najviac raz za deň)
		'mail_mention' => 1,     // e-mail, keď ma niekto spomenie @meno a nie som online (najviac raz za deň)
		'req'         => 1,
		'spam'        => 'strangers', // filter spamu v súkromných správach: strangers | all | off      // žiadosti o správu: prvá súkromná správa od neznámeho príde ako žiadosť
	);
}

function myc_prefs( $uid ) {
	global $myc_prefs_cache;
	$uid = (int) $uid;
	if ( ! $uid ) {
		return myc_pref_defaults();
	}
	if ( ! isset( $myc_prefs_cache[ $uid ] ) ) {
		$p                        = get_user_meta( $uid, 'myc_prefs', true );
		$myc_prefs_cache[ $uid ] = array_merge( myc_pref_defaults(), is_array( $p ) ? $p : array() );
		// stav sa vráti sám (napr. Nerušiť na 1 hodinu): po čase späť na Online
		if ( (int) $myc_prefs_cache[ $uid ]['st_until'] && (int) $myc_prefs_cache[ $uid ]['st_until'] <= time() ) {
			$myc_prefs_cache[ $uid ]['status']   = 'online';
			$myc_prefs_cache[ $uid ]['st_until'] = 0;
			update_user_meta( $uid, 'myc_prefs', $myc_prefs_cache[ $uid ] );
		}
	}
	return $myc_prefs_cache[ $uid ];
}

/** Fotka používateľa v chate (adresa) alebo prázdne = iniciály. */
function myc_avatar( $uid ) {
	$p = myc_prefs( $uid );
	if ( 'upload' === $p['av'] && $p['avurl'] ) {
		return $p['avurl'];
	}
	if ( 'account' === $p['av'] ) {
		return (string) get_avatar_url( $uid, array( 'size' => 96 ) );
	}
	return '';
}

/** Vzhľad autora pre správy a zoznam online: fotka, farba, písmo, stav. */
function myc_user_look( $uid ) {
	global $myc_look_cache;
	$uid = (int) $uid;
	if ( ! isset( $myc_look_cache[ $uid ] ) ) {
		$p                       = myc_prefs( $uid );
		$myc_look_cache[ $uid ] = array(
			'av' => myc_avatar( $uid ),
			'c'  => $p['color'],
			'f'  => 'system' === $p['font'] ? '' : $p['font'],
			'st' => 'invisible' === $p['status'] ? 'online' : $p['status'], // neviditeľný pri vlastných správach vyzerá ako online
			'sx' => $p['stext'],
			'nw' => function_exists( 'myc_is_newbie' ) && myc_is_newbie( $uid ) ? 1 : 0, // 🌱 nováčik 7 dní (0.86.0)
		);
	}
	return $myc_look_cache[ $uid ];
}

/** Kontrola mena v chate: 2 až 24 znakov, nie meno iného používateľa ani zakázané. Vráti meno alebo WP_Error. */
function myc_check_nick( $nick, $uid ) {
	global $wpdb;
	$nick = trim( preg_replace( '/\s+/u', ' ', sanitize_text_field( (string) $nick ) ) );
	if ( '' === $nick ) {
		return '';
	}
	if ( mb_strlen( $nick ) < 2 || mb_strlen( $nick ) > 24 || ! preg_match( '/^[\p{L}\p{N} ._-]+$/u', $nick ) ) {
		return new WP_Error( 'myc_nick', 'Meno v chate: 2 až 24 znakov, písmená, čísla, medzera, bodka, pomlčka.' );
	}
	if ( myc_filter( $nick ) !== $nick ) {
		return new WP_Error( 'myc_nick', 'Meno obsahuje zakázané slovo.' );
	}
	$n   = mb_strtolower( $nick );
	$own = get_userdata( $uid );
	if ( in_array( $n, array( 'admin', 'administrator', 'hedlajner', 'moderator', 'správca', 'spravca', 'robo', 'system', 'hosť', 'host' ), true ) && ! user_can( $uid, 'manage_options' ) ) {
		return new WP_Error( 'myc_nick', 'Toto meno je rezervované.' );
	}
	$taken = $wpdb->get_var( $wpdb->prepare( "SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'myc_nick' AND LOWER(meta_value) = %s AND user_id <> %d LIMIT 1", $n, $uid ) );
	if ( ! $taken ) {
		$taken = $wpdb->get_var( $wpdb->prepare( "SELECT ID FROM {$wpdb->users} WHERE ( LOWER(display_name) = %s OR LOWER(user_login) = %s ) AND ID <> %d LIMIT 1", $n, $n, $uid ) );
	}
	if ( $taken ) {
		return new WP_Error( 'myc_nick', 'Toto meno už používa niekto iný.' );
	}
	unset( $own );
	return $nick;
}

/** Nastavenia pre prehliadač (aj zoznamy možností). */
function myc_prefs_out( $uid ) {
	$p = myc_prefs( $uid );
	$u = get_userdata( $uid );
	return array(
		'prefs'    => $p,
		'name'     => myc_name( $uid ),
		'account'  => $u ? $u->display_name : '',
		'accAv'    => (string) get_avatar_url( $uid, array( 'size' => 96 ) ),
		'av'       => myc_avatar( $uid ),
		'fonts'    => array_map( function ( $f ) {
			return array( $f[0], $f[1] );
		}, myc_pref_fonts() ),
		'colors'   => myc_pref_colors(),
		'statuses' => myc_pref_statuses(),
		'banners'  => myc_pref_banners(),
		'url'      => function_exists( 'myc_profile_url' ) ? myc_profile_url( $uid ) : '',
		'handle'   => function_exists( 'myc_handle' ) ? myc_handle( $uid ) : '',
		'canHandle' => function_exists( 'myc_can_handle' ) && myc_can_handle( $uid ),
		'since'    => $u ? wp_date( 'j. n. Y', strtotime( $u->user_registered . ' UTC' ) ) : '',
		'nickLock' => myc_nick_locked( $uid ), // 1.0.12: '' alebo dátum, odkedy sa dá meno znova zmeniť
		'badges'   => function_exists( 'myc_user_badges' ) ? myc_user_badges( $uid ) : array(),
		'act'      => function_exists( 'myc_user_activity' ) ? myc_user_activity( $uid, $uid ) : null,
		'tagList'  => myc_pref_tags(),
		'wst'      => function_exists( 'myc_live_token' ) && myc_live_ws() ? myc_live_token( $uid ) : '',
	);
}

add_action( 'rest_api_init', function () {
	$ns   = 'my-chat/v1';
	$user = function () {
		return is_user_logged_in();
	};
	register_rest_route( $ns, '/prefs', array(
		array( 'methods' => 'GET', 'callback' => function () {
			return rest_ensure_response( myc_prefs_out( get_current_user_id() ) );
		}, 'permission_callback' => $user ),
		array( 'methods' => 'POST', 'callback' => 'myc_rest_prefs_save', 'permission_callback' => $user ),
	) );
	register_rest_route( $ns, '/avatar', array(
		array( 'methods' => 'POST', 'callback' => 'myc_rest_avatar', 'permission_callback' => $user ),
		array( 'methods' => 'DELETE', 'callback' => 'myc_rest_avatar_del', 'permission_callback' => $user ),
	) );
	register_rest_route( $ns, '/bg', array(
		array( 'methods' => 'POST', 'callback' => 'myc_rest_bg', 'permission_callback' => $user ),
		array( 'methods' => 'DELETE', 'callback' => 'myc_rest_bg_del', 'permission_callback' => $user ),
	) );
} );

/**
 * 1.0.12 (Robo 30. 11. 2026): meno v chate sa dá zmeniť len raz za 60 dní. Po prvej zmene je 15 minút na doladenie
 * (písanie, preklep), potom je zamknuté do uplynutia 60 dní. Správca webu bez obmedzenia.
 * Vracia '' (smie meniť) alebo dátum, odkedy znova smie.
 */
const MYC_NICK_DAYS = 60;
function myc_nick_locked( $uid ) {
	if ( user_can( (int) $uid, 'manage_options' ) ) {
		return '';
	}
	$t = (int) get_user_meta( (int) $uid, 'myc_nick_chg', true );
	if ( ! $t || time() - $t < 15 * MINUTE_IN_SECONDS || time() - $t >= MYC_NICK_DAYS * DAY_IN_SECONDS ) {
		return '';
	}
	return wp_date( 'j. n. Y', $t + MYC_NICK_DAYS * DAY_IN_SECONDS );
}

function myc_rest_prefs_save( WP_REST_Request $req ) {
	$uid = get_current_user_id();
	$p   = myc_prefs( $uid );
	$in  = (array) $req->get_json_params();
	if ( array_key_exists( 'nick', $in ) ) {
		$n = myc_check_nick( $in['nick'], $uid );
		if ( is_wp_error( $n ) ) {
			$n->add_data( array( 'status' => 400 ) );
			return $n;
		}
		if ( $n !== $p['nick'] ) {
			$lk = myc_nick_locked( $uid );
			if ( '' !== $lk ) {
				return new WP_Error( 'myc_nick_lock', 'Meno v chate si môžeš zmeniť len raz za ' . MYC_NICK_DAYS . ' dní. Ďalšia zmena bude možná od ' . $lk . '.', array( 'status' => 400 ) );
			}
			$t0 = (int) get_user_meta( $uid, 'myc_nick_chg', true );
			if ( ! $t0 || time() - $t0 >= 15 * MINUTE_IN_SECONDS ) {
				update_user_meta( $uid, 'myc_nick_chg', time() ); // začiatok 60 dní (15 min na doladenie)
			}
		}
		$p['nick'] = $n;
	}
	if ( isset( $in['av'] ) && in_array( $in['av'], array( 'initials', 'account', 'upload' ), true ) ) {
		$p['av'] = 'upload' === $in['av'] && ! $p['avurl'] ? 'initials' : $in['av'];
	}
	if ( isset( $in['bio'] ) ) {
		$p['bio'] = mb_substr( myc_filter( trim( preg_replace( "/\n{3,}/", "\n\n", sanitize_textarea_field( (string) $in['bio'] ) ) ) ), 0, 190 );
	}
	if ( isset( $in['city'] ) ) {
		$p['city'] = mb_substr( myc_filter( trim( sanitize_text_field( (string) $in['city'] ) ) ), 0, 40 );
	}
	if ( isset( $in['tags'] ) && is_array( $in['tags'] ) ) {
		$p['tags'] = array_slice( array_values( array_intersect( array_unique( array_map( 'strval', $in['tags'] ) ), array_keys( myc_pref_tags() ) ) ), 0, 6 );
	}
	if ( isset( $in['banner'] ) && isset( myc_pref_banners()[ (string) $in['banner'] ] ) ) {
		$p['banner'] = (string) $in['banner'];
	}
	if ( isset( $in['status'] ) && isset( myc_pref_statuses()[ $in['status'] ] ) ) {
		$p['status'] = $in['status'];
	}
	if ( array_key_exists( 'stext', $in ) ) {
		$p['stext'] = mb_substr( trim( myc_filter( sanitize_text_field( (string) $in['stext'] ) ) ), 0, 60 );
	}
	if ( isset( $in['font'] ) && isset( myc_pref_fonts()[ $in['font'] ] ) ) {
		$p['font'] = $in['font'];
	}
	if ( isset( $in['color'] ) && in_array( $in['color'], myc_pref_colors(), true ) ) {
		$p['color'] = $in['color'];
	}
	if ( isset( $in['size'] ) && in_array( $in['size'], array( 's', 'm', 'l' ), true ) ) {
		$p['size'] = $in['size'];
	}
	foreach ( array( 'sound', 'notify', 'mail_friend', 'mail_pm', 'mail_mention', 'call_mic', 'call_snd', 'req', 'call_ns', 'call_ec', 'call_agc', 'call_ptt', 'cam_prev', 'snd_mute', 'snd_join', 'show_seen', 'show_common', 'wt_beep', 'show_act', 'link_pv', 'quiet', 'friend_on', 'smile_conv', 'enter_send', 'spell', 'a11y_hc', 'a11y_big', 'a11y_ul', 'a11y_names', 'art' ) as $k ) {
		if ( isset( $in[ $k ] ) ) {
			$p[ $k ] = $in[ $k ] ? 1 : 0;
		}
	}
	if ( isset( $in['spam'] ) && in_array( $in['spam'], array( 'strangers', 'all', 'off' ), true ) ) {
		$p['spam'] = $in['spam'];
	}
	foreach ( array( 'snd_pm', 'snd_room' ) as $k ) {
		if ( isset( $in[ $k ] ) && isset( myc_pref_sounds()[ $in[ $k ] ] ) ) {
			$p[ $k ] = $in[ $k ];
		}
	}
	foreach ( array( 'quiet_from', 'quiet_to' ) as $k ) {
		if ( isset( $in[ $k ] ) && preg_match( '/^([01]\d|2[0-3]):[0-5]\d$/', (string) $in[ $k ] ) ) {
			$p[ $k ] = (string) $in[ $k ];
		}
	}
	if ( isset( $in['a11y_motion'] ) && in_array( $in['a11y_motion'], array( 'auto', 'reduce', 'full' ), true ) ) {
		$p['a11y_motion'] = $in['a11y_motion'];
	}
	if ( isset( $in['img_hide'] ) && in_array( $in['img_hide'], array( 'off', 'strangers', 'all' ), true ) ) {
		$p['img_hide'] = $in['img_hide'];
	}
	if ( isset( $in['st_until'] ) ) {
		$t             = (int) $in['st_until'];
		$p['st_until'] = $t > time() && $t < time() + 8 * DAY_IN_SECONDS ? $t : 0;
	}
	if ( isset( $in['emo_size'] ) && in_array( $in['emo_size'], array( 's', 'm', 'l' ), true ) ) {
		$p['emo_size'] = $in['emo_size'];
	}
	if ( isset( $in['emo_font'] ) && in_array( $in['emo_font'], array( 'noto', 'system' ), true ) ) {
		$p['emo_font'] = $in['emo_font'];
	}
	if ( isset( $in['emo_tone'] ) && in_array( (string) $in['emo_tone'], array( '', '1f3fb', '1f3fc', '1f3fd', '1f3fe', '1f3ff' ), true ) ) {
		$p['emo_tone'] = (string) $in['emo_tone'];
	}
	if ( isset( $in['ttl_def'] ) ) {
		$t = (int) $in['ttl_def'];
		$p['ttl_def'] = in_array( $t, array( 0, 300, 3600, 86400, 604800, 2592000 ), true ) ? $t : 0;
	}
	if ( isset( $in['quick_rx'] ) && is_array( $in['quick_rx'] ) ) {
		$q = array();
		foreach ( array_slice( $in['quick_rx'], 0, 8 ) as $e ) {
			$e = trim( (string) $e );
			if ( '' !== $e && mb_strlen( $e ) <= 16 && preg_match( '/[^\x00-\x7F]/', $e ) && ! preg_match( '/[<>"\'&\s]/', $e ) ) {
				$q[] = $e;
			}
		}
		$p['quick_rx'] = $q;
	}
	if ( isset( $in['rx_notify'] ) && in_array( $in['rx_notify'], array( 'off', 'dm', 'all' ), true ) ) {
		$p['rx_notify'] = $in['rx_notify'];
	}
	if ( isset( $in['art_cats'] ) && is_array( $in['art_cats'] ) ) {
		$p['art_cats'] = array_slice( array_values( array_unique( array_filter( array_map( 'intval', $in['art_cats'] ) ) ) ), 0, 50 );
	}
	if ( isset( $in['push_delay'] ) && in_array( (int) $in['push_delay'], array( 0, 1, 5, 10 ), true ) ) {
		$p['push_delay'] = (int) $in['push_delay'];
	}
	if ( isset( $in['mview'] ) && in_array( $in['mview'], array( 'def', 'own' ), true ) ) {
		$p['mview'] = $in['mview'];
	}
	if ( isset( $in['mfont'] ) && isset( myc_pref_fonts()[ $in['mfont'] ] ) ) {
		$p['mfont'] = $in['mfont'];
	}
	if ( isset( $in['mcolor'] ) && in_array( $in['mcolor'], myc_pref_colors(), true ) ) {
		$p['mcolor'] = $in['mcolor'];
	}
	if ( isset( $in['bg'] ) && in_array( $in['bg'], array( 'day', 'own', 'grad' ), true ) ) {
		$p['bg'] = 'own' === $in['bg'] && empty( $p['bgurl'] ) ? 'day' : $in['bg'];
	}
	if ( isset( $in['bgcol'] ) && preg_match( '/^#[0-9a-f]{6}$/i', (string) $in['bgcol'] ) ) {
		$p['bgcol'] = strtolower( $in['bgcol'] );
	}
	if ( isset( $in['theme'] ) && in_array( $in['theme'], array( 'dark', 'black', 'light', 'auto' ), true ) ) {
		$p['theme'] = $in['theme'];
	}
	if ( isset( $in['density'] ) && in_array( $in['density'], array( 'cozy', 'normal', 'compact' ), true ) ) {
		$p['density'] = $in['density'];
	}
	if ( isset( $in['gap'] ) ) {
		$p['gap'] = max( 0, min( 24, (int) $in['gap'] ) );
	}
	if ( isset( $in['prof_vis'] ) && in_array( $in['prof_vis'], array( 'all', 'users', 'friends' ), true ) ) {
		$p['prof_vis'] = $in['prof_vis'];
	}
	if ( isset( $in['friend_req'] ) && in_array( $in['friend_req'], array( 'all', 'fof', 'none' ), true ) ) {
		$p['friend_req'] = $in['friend_req'];
	}
	if ( isset( $in['snd_vol'] ) ) {
		$p['snd_vol'] = max( 0, min( 100, (int) $in['snd_vol'] ) );
	}
	if ( isset( $in['scr_q'] ) && in_array( $in['scr_q'], array( 'text', 's30', 's60', 'max', 'eco' ), true ) ) {
		$p['scr_q'] = $in['scr_q'];
	}
	if ( isset( $in['mutes'] ) && is_array( $in['mutes'] ) ) {
		$p['mutes'] = array_slice( array_values( array_unique( array_filter( array_map( 'intval', $in['mutes'] ) ) ) ), 0, 300 );
	}
	if ( isset( $in['favs'] ) && is_array( $in['favs'] ) ) {
		$p['favs'] = array_slice( array_values( array_unique( array_filter( array_map( 'intval', $in['favs'] ) ) ) ), 0, 40 );
	}
	if ( isset( $in['bells'] ) && is_array( $in['bells'] ) ) {
		$p['bells'] = array_slice( array_values( array_unique( array_filter( array_map( 'intval', $in['bells'] ) ) ) ), 0, 300 );
	}
	if ( isset( $in['pm'] ) && in_array( $in['pm'], array( 'all', 'users', 'none' ), true ) ) {
		$p['pm'] = $in['pm'];
	}
	update_user_meta( $uid, 'myc_prefs', $p );
	if ( '' !== $p['nick'] ) {
		update_user_meta( $uid, 'myc_nick', $p['nick'] );
	} else {
		delete_user_meta( $uid, 'myc_nick' );
	}
	myc_prefs_flush( $uid );
	return rest_ensure_response( myc_prefs_out( $uid ) );
}

/** Po zmene: vynuluje pamäť v tejto požiadavke a dá vedieť ostatným (prekreslia mená a fotky). */
function myc_prefs_flush( $uid ) {
	global $myc_prefs_cache, $myc_look_cache;
	unset( $myc_prefs_cache[ $uid ], $myc_look_cache[ $uid ] );
	wp_cache_delete( $uid, 'user_meta' );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}

function myc_avatar_dir() {
	$u = wp_upload_dir();
	return array( trailingslashit( $u['basedir'] ) . 'my-chat/av/', trailingslashit( $u['baseurl'] ) . 'my-chat/av/' );
}

function myc_avatar_remove_file( $url ) {
	list( $dir, $base ) = myc_avatar_dir();
	if ( $url && 0 === strpos( $url, $base ) ) {
		$f = $dir . basename( wp_parse_url( $url, PHP_URL_PATH ) );
		if ( file_exists( $f ) ) {
			wp_delete_file( $f );
		}
	}
}

/** Nahratie fotky: obrázok do 5 MB, orezaný na štvorec 192 × 192 (JPEG alebo WebP). */
function myc_rest_avatar( WP_REST_Request $req ) {
	$uid   = get_current_user_id();
	$files = $req->get_file_params();
	$f     = $files['file'] ?? null;
	if ( ! $f || ! empty( $f['error'] ) || ! is_uploaded_file( $f['tmp_name'] ) ) {
		return new WP_Error( 'myc_av', 'Fotku sa nepodarilo nahrať.', array( 'status' => 400 ) );
	}
	if ( $f['size'] > 5 * MB_IN_BYTES ) {
		return new WP_Error( 'myc_av', 'Fotka môže mať najviac 5 MB.', array( 'status' => 400 ) );
	}
	$type = wp_check_filetype_and_ext( $f['tmp_name'], $f['name'], array( 'jpg|jpeg|jpe' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'gif' => 'image/gif' ) );
	$info = @getimagesize( $f['tmp_name'] ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
	if ( empty( $type['type'] ) || ! $info ) {
		return new WP_Error( 'myc_av', 'Fotka musí byť obrázok JPG, PNG, WebP alebo GIF.', array( 'status' => 400 ) );
	}
	$ed = wp_get_image_editor( $f['tmp_name'] );
	if ( is_wp_error( $ed ) ) {
		return new WP_Error( 'myc_av', 'Fotku sa nepodarilo spracovať.', array( 'status' => 400 ) );
	}
	$ed->resize( 192, 192, true );
	$ed->set_quality( 85 );
	list( $dir, $base ) = myc_avatar_dir();
	wp_mkdir_p( $dir );
	if ( ! file_exists( $dir . 'index.html' ) ) {
		file_put_contents( $dir . 'index.html', '' ); // phpcs:ignore WordPress.WP.AlternativeFunctions
	}
	$mime = $ed->supports_mime_type( 'image/webp' ) ? 'image/webp' : 'image/jpeg';
	$name = $uid . '-' . wp_generate_password( 10, false ) . ( 'image/webp' === $mime ? '.webp' : '.jpg' );
	$saved = $ed->save( $dir . $name, $mime );
	if ( is_wp_error( $saved ) ) {
		return new WP_Error( 'myc_av', 'Fotku sa nepodarilo uložiť.', array( 'status' => 500 ) );
	}
	$p = myc_prefs( $uid );
	myc_avatar_remove_file( $p['avurl'] );
	$p['avurl'] = $base . $name;
	$p['av']    = 'upload';
	update_user_meta( $uid, 'myc_prefs', $p );
	myc_prefs_flush( $uid );
	return rest_ensure_response( myc_prefs_out( $uid ) );
}

function myc_rest_avatar_del() {
	$uid = get_current_user_id();
	$p   = myc_prefs( $uid );
	myc_avatar_remove_file( $p['avurl'] );
	$p['avurl'] = '';
	if ( 'upload' === $p['av'] ) {
		$p['av'] = 'initials';
	}
	update_user_meta( $uid, 'myc_prefs', $p );
	myc_prefs_flush( $uid );
	return rest_ensure_response( myc_prefs_out( $uid ) );
}

/* Vlastné pozadie aplikácie: jeden obrázok na používateľa, zmenšený najviac na 2560 px (WebP alebo JPEG). */
function myc_bg_dir() {
	$u = wp_upload_dir();
	return array( trailingslashit( $u['basedir'] ) . 'my-chat/bg/', trailingslashit( $u['baseurl'] ) . 'my-chat/bg/' );
}

function myc_bg_remove_file( $url ) {
	list( $dir, $base ) = myc_bg_dir();
	if ( $url && 0 === strpos( $url, $base ) ) {
		$f = $dir . basename( wp_parse_url( $url, PHP_URL_PATH ) );
		if ( file_exists( $f ) ) {
			wp_delete_file( $f );
		}
	}
}

function myc_rest_bg( WP_REST_Request $req ) {
	$uid   = get_current_user_id();
	$files = $req->get_file_params();
	$f     = $files['file'] ?? null;
	if ( ! $f || ! empty( $f['error'] ) || ! is_uploaded_file( $f['tmp_name'] ) ) {
		return new WP_Error( 'myc_bg', 'Obrázok sa nepodarilo nahrať.', array( 'status' => 400 ) );
	}
	if ( $f['size'] > 10 * MB_IN_BYTES ) {
		return new WP_Error( 'myc_bg', 'Obrázok môže mať najviac 10 MB.', array( 'status' => 400 ) );
	}
	$type = wp_check_filetype_and_ext( $f['tmp_name'], $f['name'], array( 'jpg|jpeg|jpe' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp' ) );
	$info = @getimagesize( $f['tmp_name'] ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
	if ( empty( $type['type'] ) || ! $info ) {
		return new WP_Error( 'myc_bg', 'Pozadie musí byť obrázok JPG, PNG alebo WebP.', array( 'status' => 400 ) );
	}
	$ed = wp_get_image_editor( $f['tmp_name'] );
	if ( is_wp_error( $ed ) ) {
		return new WP_Error( 'myc_bg', 'Obrázok sa nepodarilo spracovať.', array( 'status' => 400 ) );
	}
	if ( method_exists( $ed, 'maybe_exif_rotate' ) ) {
		$ed->maybe_exif_rotate();
	}
	$sz = $ed->get_size();
	if ( $sz['width'] > 2560 || $sz['height'] > 2560 ) {
		$ed->resize( 2560, 2560, false );
	}
	$ed->set_quality( 82 );
	list( $dir, $base ) = myc_bg_dir();
	wp_mkdir_p( $dir );
	if ( ! file_exists( $dir . 'index.html' ) ) {
		file_put_contents( $dir . 'index.html', '' ); // phpcs:ignore WordPress.WP.AlternativeFunctions
	}
	$mime  = $ed->supports_mime_type( 'image/webp' ) ? 'image/webp' : 'image/jpeg';
	$name  = $uid . '-' . wp_generate_password( 10, false ) . ( 'image/webp' === $mime ? '.webp' : '.jpg' );
	$saved = $ed->save( $dir . $name, $mime );
	if ( is_wp_error( $saved ) ) {
		return new WP_Error( 'myc_bg', 'Obrázok sa nepodarilo uložiť.', array( 'status' => 500 ) );
	}
	$p = myc_prefs( $uid );
	myc_bg_remove_file( $p['bgurl'] );
	$p['bgurl'] = $base . $name;
	$p['bg']    = 'own';
	update_user_meta( $uid, 'myc_prefs', $p );
	myc_prefs_flush( $uid );
	return rest_ensure_response( myc_prefs_out( $uid ) );
}

function myc_rest_bg_del() {
	$uid = get_current_user_id();
	$p   = myc_prefs( $uid );
	myc_bg_remove_file( $p['bgurl'] );
	$p['bgurl'] = '';
	if ( 'own' === $p['bg'] ) {
		$p['bg'] = 'day';
	}
	update_user_meta( $uid, 'myc_prefs', $p );
	myc_prefs_flush( $uid );
	return rest_ensure_response( myc_prefs_out( $uid ) );
}

/* Zmazanie používateľa: aj jeho fotka v chate. */
add_action( 'delete_user', function ( $uid ) {
	$p = get_user_meta( $uid, 'myc_prefs', true );
	if ( is_array( $p ) && ! empty( $p['avurl'] ) ) {
		myc_avatar_remove_file( $p['avurl'] );
	}
	if ( is_array( $p ) && ! empty( $p['bgurl'] ) ) {
		myc_bg_remove_file( $p['bgurl'] );
	}
} );

/* ------------------------------------------------------------------ sprievodca chatom (0.83.0) */

/* Nový účet: pri prvom otvorení chatu sa ukáže sprievodca (starší používatelia si ho spustia v Nastaveniach). */
add_action( 'user_register', function ( $uid ) {
	update_user_meta( (int) $uid, 'myc_onb', 'todo' );
} );
add_action( 'my_users_user_created', function ( $uid ) {
	if ( 'done' !== get_user_meta( (int) $uid, 'myc_onb', true ) ) {
		update_user_meta( (int) $uid, 'myc_onb', 'todo' );
	}
} );

function myc_onb_todo( $uid ) {
	return $uid && 'todo' === get_user_meta( (int) $uid, 'myc_onb', true );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/onb', array( 'methods' => 'POST', 'permission_callback' => 'is_user_logged_in', 'callback' => function ( WP_REST_Request $req ) {
		update_user_meta( get_current_user_id(), 'myc_onb', 'done' );
		return rest_ensure_response( array( 'ok' => true, 'step' => sanitize_key( (string) $req->get_param( 'step' ) ) ) );
	} ) );
} );
