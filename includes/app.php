<?php
/**
 * My Chat: aplikácia na celú stránku. Zatiaľ na hedlajner.sk/my-chat (neskôr subdoména chat.hedlajner.sk).
 * Pozadie je obrázok dňa z webu (My Image Generator), režimy Telefón a Desktop (chat.js, assets/app.css).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** 0.99.5: súbory chatu z vlastnej adresy (chat.hedlajner.sk), nie z hedlajner.sk – kontrola prehliadača WebSupportu na hlavnej doméne by ich zablokovala a chat by ostal biely. */
function myc_app_asset( $file ) {
	return (string) wp_parse_url( MYC_URL, PHP_URL_PATH ) . 'assets/' . $file;
}

function myc_app_path() {
	return '/my-chat/';
}

/** Hlavný web (bez lomky na konci), aj keď požiadavka prišla na subdoménu. */
function myc_main_url() {
	return untrailingslashit( get_option( 'home' ) );
}

/** Subdoména chatu: chat.hedlajner.sk (rovnaký WordPress, služba na hostingu ukazuje do toho istého priečinka). */
function myc_app_host() {
	$p = wp_parse_url( myc_main_url() );
	return strtolower( 'chat.' . preg_replace( '/^www\./', '', $p['host'] ?? 'localhost' ) );
}

function myc_app_on() {
	return isset( $_SERVER['HTTP_HOST'] ) && strtolower( preg_replace( '/:\d+$/', '', (string) $_SERVER['HTTP_HOST'] ) ) === myc_app_host();
}

/** Adresa chatu: subdoména, keď už funguje (prvá požiadavka na ňu to zapíše), inak hedlajner.sk/my-chat. */
function myc_app_url() {
	return get_option( 'myc_subdomain_ok' ) ? 'https://' . myc_app_host() . '/' : myc_main_url() . myc_app_path();
}

add_action( 'wp_loaded', function () {
	if ( is_admin() || wp_doing_ajax() || wp_doing_cron() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
		return;
	}
	$uri  = isset( $_SERVER['REQUEST_URI'] ) ? (string) $_SERVER['REQUEST_URI'] : '/';
	$path = (string) wp_parse_url( $uri, PHP_URL_PATH );
	if ( ! myc_app_on() ) {
		// pozvánka do kanála na hlavnom webe: hedlajner.sk/my-chat/k/kód
		if ( preg_match( '#^' . preg_quote( untrailingslashit( myc_app_path() ), '#' ) . '/k/([a-z0-9]{4,16})/?$#i', $path, $km ) ) {
			if ( get_option( 'myc_subdomain_ok' ) ) {
				wp_redirect( myc_app_url() . 'k/' . strtolower( $km[1] ), 302 ); // phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect
				exit;
			}
			myc_render_app( strtolower( $km[1] ) );
			exit;
		}
		// 1.0.47: pozvánka do miestnosti na hlavnom webe: hedlajner.sk/my-chat/m/slug
		if ( preg_match( '#^' . preg_quote( untrailingslashit( myc_app_path() ), '#' ) . '/m/([a-z0-9-]{2,60})/?$#i', $path, $mm ) ) {
			if ( get_option( 'myc_subdomain_ok' ) ) {
				wp_redirect( myc_app_url() . 'm/' . strtolower( $mm[1] ) . ( isset( $_GET['hlas'] ) ? '?hlas' : '' ), 302 ); // phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect,WordPress.Security.NonceVerification
				exit;
			}
			myc_render_app( '', 0, myc_room_by_slug( $mm[1] ) );
			exit;
		}
		// profil na hlavnom webe: hedlajner.sk/my-chat/u/adresa
		if ( preg_match( '#^' . preg_quote( untrailingslashit( myc_app_path() ), '#' ) . '/u/([a-z0-9-]{3,24})/?$#i', $path, $um ) ) {
			$pid = myc_handle_user( $um[1] );
			if ( $pid && get_option( 'myc_subdomain_ok' ) ) {
				wp_redirect( myc_profile_url( $pid ), 302 ); // phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect
				exit;
			}
			myc_render_app( '', $pid ? $pid : -1 );
			exit;
		}
		// pozývacia stránka na hlavnom webe: hedlajner.sk/my-chat/vitaj
		if ( preg_match( '#^' . preg_quote( untrailingslashit( myc_app_path() ), '#' ) . '/vitaj/?$#i', $path ) ) {
			if ( get_option( 'myc_subdomain_ok' ) ) {
				wp_redirect( myc_welcome_url(), 301 ); // phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect
				exit;
			}
			myc_render_welcome();
			exit;
		}
		if ( untrailingslashit( $path ) === untrailingslashit( myc_app_path() ) ) {
			if ( get_option( 'myc_subdomain_ok' ) ) {
				wp_redirect( myc_app_url(), 301 ); // phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect -- vlastná subdoména
				exit;
			}
			myc_render_app();
			exit;
		}
		return;
	}
	// subdoména chat.hedlajner.sk
	if ( ! get_option( 'myc_subdomain_ok' ) && is_ssl() ) {
		update_option( 'myc_subdomain_ok', 1, false );
	}
	if ( 0 === strpos( $path, '/wp-json/' ) ) {
		return; // REST chatu na tej istej adrese
	}
	if ( in_array( $path, array( '', '/', '/index.php' ), true ) ) {
		myc_render_app();
		exit;
	}
	if ( preg_match( '#^/vitaj/?$#i', $path ) ) {
		myc_render_welcome(); // pozývacia stránka
		exit;
	}
	if ( preg_match( '#^/k/([a-z0-9]{4,16})/?$#i', $path, $km ) ) {
		myc_render_app( strtolower( $km[1] ) ); // pozvánka do kanála
		exit;
	}
	if ( preg_match( '#^/m/([a-z0-9-]{2,60})/?$#i', $path, $mm ) ) {
		myc_render_app( '', 0, myc_room_by_slug( $mm[1] ) ); // 1.0.47: pozvánka do miestnosti
		exit;
	}
	if ( preg_match( '#^/u/([a-z0-9-]{3,24})/?$#i', $path, $um ) ) {
		$pid = myc_handle_user( $um[1] );
		myc_render_app( '', $pid ? $pid : -1 ); // verejný profil (neznáma adresa = 404)
		exit;
	}
	if ( '/robots.txt' === $path ) {
		status_header( 200 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		echo "User-agent: *\nAllow: /\n";
		exit;
	}
	wp_redirect( myc_main_url() . $uri, 301 ); // phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect -- hlavný web
	exit;
}, 1 );

/** Obrázok dňa z Wikimedia Commons (Picture of the day), uložený na 6 hodín; ak sa nedá načítať, obrázok dňa webu (My Image Generator). */
function myc_day_image() {
	$day = wp_date( 'Y-m-d' );
	$key = 'myc_potd_' . $day;
	$c   = get_transient( $key );
	if ( is_array( $c ) ) {
		return $c;
	}
	$out = myc_commons_potd( $day );
	if ( ! $out ) {
		$out = array( 'img' => '', 'title' => '', 'author' => '', 'license' => '', 'page' => '', 'source' => '' );
		if ( function_exists( 'mig_daily_item' ) && function_exists( 'mig_daily_public' ) && function_exists( 'mig_today' ) ) {
			$p = mig_daily_public( mig_daily_item( mig_today() ) );
			if ( $p && ! empty( $p['img'] ) ) {
				$out = array( 'img' => $p['img'], 'title' => (string) $p['title'], 'author' => (string) $p['author'], 'license' => '', 'page' => '', 'source' => 'Hedlajner' );
			}
		}
		set_transient( $key, $out, HOUR_IN_SECONDS ); // skúsi znova o hodinu
		return $out;
	}
	set_transient( $key, $out, 6 * HOUR_IN_SECONDS );
	return $out;
}

/** Picture of the day z Wikimedia Commons cez API: názov súboru zo šablóny Potd/dátum, potom náhľad 2560 px a autor. */
function myc_commons_potd( $day ) {
	$api = 'https://commons.wikimedia.org/w/api.php';
	$ua  = array( 'timeout' => 12, 'user-agent' => 'MyChat/' . MYC_VERSION . ' (' . home_url( '/' ) . ')' );
	$r   = wp_remote_get( add_query_arg( array( 'action' => 'expandtemplates', 'prop' => 'wikitext', 'format' => 'json', 'text' => '{{Potd/' . $day . '}}' ), $api ), $ua );
	$d   = is_wp_error( $r ) ? null : json_decode( wp_remote_retrieve_body( $r ), true );
	$f   = trim( (string) ( $d['expandtemplates']['wikitext'] ?? '' ) );
	if ( '' === $f || false !== strpos( $f, '{{' ) ) {
		return null;
	}
	$r  = wp_remote_get( add_query_arg( array( 'action' => 'query', 'prop' => 'imageinfo', 'iiprop' => 'url|mime|extmetadata', 'iiurlwidth' => 2560, 'format' => 'json', 'titles' => 'File:' . $f ), $api ), $ua );
	$d  = is_wp_error( $r ) ? null : json_decode( wp_remote_retrieve_body( $r ), true );
	$pg = is_array( $d['query']['pages'] ?? null ) ? reset( $d['query']['pages'] ) : null;
	$ii = $pg['imageinfo'][0] ?? null;
	if ( ! $ii || 0 !== strpos( (string) ( $ii['mime'] ?? '' ), 'image/' ) ) {
		return null;
	}
	$m     = $ii['extmetadata'] ?? array();
	$clean = function ( $k ) use ( $m ) {
		return trim( preg_replace( '/\s+/', ' ', wp_strip_all_tags( html_entity_decode( (string) ( $m[ $k ]['value'] ?? '' ), ENT_QUOTES, 'UTF-8' ) ) ) );
	};
	$title = $clean( 'ObjectName' );
	if ( '' === $title ) {
		$title = preg_replace( '/\.[a-z0-9]+$/i', '', $f );
	}
	return array(
		'img'     => esc_url_raw( $ii['thumburl'] ?? $ii['url'] ),
		'title'   => mb_substr( $title, 0, 140 ),
		'author'  => mb_substr( $clean( 'Artist' ), 0, 80 ),
		'license' => $clean( 'LicenseShortName' ),
		'page'    => esc_url_raw( $ii['descriptionurl'] ?? '' ),
		'source'  => 'Wikimedia Commons',
	);
}

/**
 * Adresa profilu: chat.hedlajner.sk/u/adresa. Každý dostane náhodných 6 malých písmen (neprezradí číslo účtu),
 * od úrovne 4 si môže dať vlastnú (3 až 24 znakov: malé písmená, číslice, pomlčka).
 */
const MYC_HANDLE_LEVEL = 4;

function myc_handle( $id ) {
	$id = (int) $id;
	$h  = (string) get_user_meta( $id, 'myc_handle', true );
	if ( '' !== $h ) {
		return $h;
	}
	do {
		$h = '';
		for ( $i = 0; $i < 6; $i++ ) {
			$h .= chr( 97 + random_int( 0, 25 ) );
		}
	} while ( myc_handle_user( $h ) || myc_handle_reserved( $h ) );
	update_user_meta( $id, 'myc_handle', $h );
	return $h;
}

function myc_handle_user( $h ) {
	global $wpdb;
	$h = strtolower( (string) $h );
	return (int) $wpdb->get_var( $wpdb->prepare( "SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'myc_handle' AND meta_value = %s LIMIT 1", $h ) );
}

function myc_handle_reserved( $h ) {
	return in_array( $h, array( 'admin', 'administrator', 'hedlajner', 'spravca', 'moderator', 'support', 'podpora', 'root', 'system', 'chat', 'redakcia', 'help', 'pomoc', 'official', 'oficialny' ), true );
}

function myc_can_handle( $id ) {
	return user_can( $id, 'manage_options' ) || ( function_exists( 'my_users_level' ) && my_users_level( $id ) >= MYC_HANDLE_LEVEL );
}

function myc_profile_url( $id ) {
	return myc_app_url() . 'u/' . myc_handle( $id );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/handle', array( 'methods' => 'POST', 'callback' => function ( WP_REST_Request $req ) {
		$uid = get_current_user_id();
		if ( ! myc_can_handle( $uid ) ) {
			return new WP_Error( 'myc_level', 'Vlastnú adresu profilu si môžu nastaviť používatelia od úrovne ' . MYC_HANDLE_LEVEL . '.', array( 'status' => 403 ) );
		}
		$h = strtolower( trim( (string) $req->get_param( 'handle' ) ) );
		if ( ! preg_match( '/^[a-z0-9](?:[a-z0-9-]{1,22})[a-z0-9]$/', $h ) || false !== strpos( $h, '--' ) ) {
			return new WP_Error( 'myc_handle', 'Adresa: 3 až 24 znakov, malé písmená bez diakritiky, číslice a pomlčka (nie na začiatku ani na konci).', array( 'status' => 400 ) );
		}
		$o = myc_handle_user( $h );
		if ( ( $o && $o !== $uid ) || ( myc_handle_reserved( $h ) && ! current_user_can( 'manage_options' ) ) || myc_filter( $h ) !== $h ) {
			return new WP_Error( 'myc_handle', 'Táto adresa je obsadená alebo nepovolená, skús inú.', array( 'status' => 400 ) );
		}
		update_user_meta( $uid, 'myc_handle', $h );
		return rest_ensure_response( array( 'ok' => true, 'url' => myc_profile_url( $uid ), 'handle' => $h ) );
	}, 'permission_callback' => 'is_user_logged_in' ) );
} );

/** 1.0.47: verejná miestnosť (kind room, aktívna, nie tajná) podľa slugu – pre pozvánku chat.hedlajner.sk/m/slug. */
function myc_room_by_slug( $slug ) {
	global $wpdb;
	$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'rooms' ) . " WHERE slug = %s AND kind = 'room' AND active = 1 AND secret = 0", strtolower( (string) $slug ) ), ARRAY_A );
	return $r ? $r : null;
}

/** 1.0.47: odkaz pozvánky do miestnosti. */
function myc_room_invite_url( $room ) {
	return ( function_exists( 'myc_app_url' ) ? myc_app_url() : home_url( '/my-chat/' ) ) . 'm/' . $room['slug'];
}

function myc_render_app( $join = '', $profile = 0, $room = null ) {
	if ( ! defined( 'DONOTCACHEPAGE' ) ) {
		define( 'DONOTCACHEPAGE', true );
	}
	nocache_headers();
	status_header( 200 );
	header( 'Content-Type: text/html; charset=utf-8' );
	$cfg         = myc_client_config();
	$meta        = null;
	$cfg['app']  = true;
	$cfg['bg']   = myc_day_image();
	$cfg['join'] = $join;
	$cfg['home'] = myc_main_url() . '/';
	$cfg['rest'] = myc_app_on() ? '/wp-json/my-chat/v1/' : $cfg['rest'];
	if ( myc_app_on() ) { // 0.99.5: súbory z vlastnej adresy (pozri myc_app_asset)
		$main = untrailingslashit( MYC_URL ) ;
		$path = untrailingslashit( (string) wp_parse_url( MYC_URL, PHP_URL_PATH ) );
		foreach ( array( 'icon', 'logo', 'lkJs' ) as $k ) {
			if ( ! empty( $cfg[ $k ] ) && 0 === strpos( (string) $cfg[ $k ], $main ) ) {
				$cfg[ $k ] = $path . substr( (string) $cfg[ $k ], strlen( $main ) );
			}
		}
	}
	if ( myc_app_on() && ! empty( $cfg['live'] ) ) {
		$cfg['live'] = (string) wp_parse_url( $cfg['live'], PHP_URL_PATH ); // live.json z tej istej domény (inak ho prehliadač zablokuje: CORS)
	}
	$pu   = $profile ? get_userdata( $profile ) : null;
	$meta = null;
	if ( $pu ) {
		$cfg['profile'] = (int) $profile;
		// náhľad pri zdieľaní: meno, fotka, a popis len ak je profil verejný pre všetkých
		$pp   = myc_prefs( $profile );
		$open = 'all' === $pp['prof_vis'];
		$meta = array(
			'title' => myc_name( $profile ) . ' · profil na Chat Hedlajner',
			'desc'  => $open && $pp['bio'] ? $pp['bio'] : 'Profil používateľa ' . myc_name( $profile ) . ' na Chat Hedlajner.',
			'img'   => myc_avatar( $profile ),
			'url'   => myc_profile_url( $profile ),
		);
	} elseif ( $profile ) {
		status_header( 404 ); // neznáma adresa profilu: otvorí sa chat
	}
	if ( $room ) {
		// 1.0.47: pozvánka do miestnosti – po načítaní sa otvorí; neprihlásený dostane prihlásenie s návratom sem
		$call            = isset( $_GET['hlas'] ); // phpcs:ignore WordPress.Security.NonceVerification -- 1.0.48: ?hlas = rovno do hlasového kanála
		$cfg['roomLink'] = array( 'id' => (int) $room['id'], 'name' => (string) $room['name'], 'guest' => $call ? 0 : (int) $room['guest_read'], 'call' => $call );
		$meta            = array(
			'title' => ( isset( $_GET['hlas'] ) ? 'Pozvánka do hlasového kanála v miestnosti ' : 'Pozvánka do miestnosti ' ) . $room['name'] . ' · Chat Hedlajner', // phpcs:ignore WordPress.Security.NonceVerification
			'desc'  => '' !== (string) $room['descr'] ? (string) $room['descr'] : 'Pridaj sa do debaty v miestnosti ' . $room['name'] . ' na chate Hedlajner.',
			'img'   => (string) get_site_icon_url( 512 ),
			'url'   => myc_room_invite_url( $room ),
		);
	}
	$back         = $pu ? myc_profile_url( $profile ) : ( $room ? myc_room_invite_url( $room ) . ( ! empty( $cfg['roomLink']['call'] ) ? '?hlas' : '' ) : myc_app_url() . ( $join ? 'k/' . $join : '' ) );
	$cfg['logout'] = is_user_logged_in() ? wp_specialchars_decode( wp_logout_url( myc_app_url() ) ) : '';
	$cfg['login'] = function_exists( 'my_users_login_page_url' ) ? my_users_login_page_url( array( 'redirect_to' => rawurlencode( $back ) ) ) : wp_login_url( $back );
	$icon        = get_site_icon_url( 192 );
	?>
<!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title><?php echo esc_html( $meta ? $meta['title'] : 'Chat Hedlajner' ); ?></title>
<?php if ( $meta ) : ?>
<meta name="robots" content="noindex">
<meta name="description" content="<?php echo esc_attr( $meta['desc'] ); ?>">
<meta property="og:type" content="<?php echo $room ? 'website' : 'profile'; ?>">
<meta property="og:title" content="<?php echo esc_attr( $meta['title'] ); ?>">
<meta property="og:description" content="<?php echo esc_attr( $meta['desc'] ); ?>">
<meta property="og:url" content="<?php echo esc_url( $meta['url'] ); ?>">
<?php if ( $meta['img'] ) : ?>
<meta property="og:image" content="<?php echo esc_url( $meta['img'] ); ?>">
<?php endif; ?>
<link rel="canonical" href="<?php echo esc_url( $meta['url'] ); ?>">
<?php endif; ?>
<meta name="theme-color" content="#0a0a0b">
<?php if ( function_exists( 'myc_pwa_head' ) ) { myc_pwa_head(); } ?>
<?php if ( function_exists( 'hl_rest_nonce_script' ) ) { hl_rest_nonce_script(); } // obnova overenia REST po dlhej nečinnosti ?>
<?php if ( function_exists( 'hl_ws_pass_script' ) ) { hl_ws_pass_script(); } // 1.0.1: priechod cez kontrolu prehliadača WebSupportu ?>
<?php if ( $icon ) : ?>
<link rel="icon" href="<?php echo esc_url( $icon ); ?>">
<?php endif; ?>
<link rel="stylesheet" href="<?php echo esc_url( myc_app_asset( 'chat.css' ) . '?ver=' . myc_asset_ver( 'chat.css' ) ); ?>">
<link rel="stylesheet" href="<?php echo esc_url( myc_app_asset( 'app.css' ) . '?ver=' . myc_asset_ver( 'app.css' ) ); ?>">
</head>
<body class="myc-page">
<noscript><p style="color:#fff;padding:20px">Chat potrebuje zapnutý JavaScript.</p></noscript>
<script>window.MYC_CONFIG = <?php echo wp_json_encode( $cfg ); ?>;</script>
<?php foreach ( myc_ext_scripts() as $myc_ext ) : // 1.0.54: rozšírenia doplnkov ?>
<script src="<?php echo esc_url( $myc_ext ); ?>"></script>
<?php endforeach; ?>
<script src="<?php echo esc_url( myc_app_asset( 'chat.js' ) . '?ver=' . myc_asset_ver( 'chat.js' ) ); ?>"></script>
<?php do_action( 'my_stats_beacon', 'chat' ); // My Stats 2.9.0: návštevnosť tejto časti webu ?>
</body>
</html>
	<?php
}

// prihlásenie na hlavnom webe sa môže vrátiť späť do chatu na subdoméne
add_filter( 'allowed_redirect_hosts', function ( $hosts ) {
	$hosts[] = myc_app_host();
	return $hosts;
} );

/* Karta na stránke Nástroje (My Users): chat.hedlajner.sk, otvorený pre každého (hostia čítajú, prihlásení píšu). */
add_filter( 'my_users_tools', function ( $tools ) {
	$url = function_exists( 'myc_app_url' ) ? myc_app_url() : '';
	if ( $url ) {
		$tools[] = array(
			'id'     => 'chat',
			'title'  => 'Chat Hedlajner',
			'desc'   => 'Miestnosti, kanály a súkromné správy, hlasové hovory, vysielačka a asistent Hedlajner. Dá sa nainštalovať ako aplikácia.',
			'url'    => $url,
			'icon'   => 'chat',
			'status' => 'ready',
		);
	}
	return $tools;
} );

