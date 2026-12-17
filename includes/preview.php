<?php
/**
 * Náhľady odkazov v správach: obrázok (aj GIF z Tenoru, Giphy) sa ukáže priamo, stránka ako karta (názov, popis, obrázok).
 * Server stránku a obrázok stiahne sám (wp_safe_remote_get, len verejné adresy, limit veľkosti) a obrázok uloží
 * do uploads/my-chat-media/ext/ – prehliadač čitateľa sa cudzieho webu nedotkne (nevidí jeho IP adresu).
 * Náhľad sa robí len pre odkazy, ktoré sú v existujúcej správe, ktorú čitateľ smie čítať. Výsledky sú v cache 7 dní.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_PV_MAX = 6291456; // 6 MB na stránku aj obrázok

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/preview/(?P<id>\d+)', array(
		'methods'             => 'GET',
		'callback'            => 'myc_rest_preview',
		'permission_callback' => '__return_true',
	) );
	// 1.0.15: náhľady v šifrovanej miestnosti – prehliadač pošle len adresy (server vidí odkaz, nie správu)
	register_rest_route( 'my-chat/v1', '/preview-url', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_preview_url',
		'permission_callback' => 'is_user_logged_in',
	) );
	register_rest_route( 'my-chat/v1', '/rooms/(?P<id>\d+)/e2pv', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_e2pv',
		'permission_callback' => 'is_user_logged_in',
	) );
} );

/** 1.0.15: má šifrovaná miestnosť zapnuté náhľady odkazov? (zapína zakladateľ kanála alebo správca webu) */
function myc_room_e2pv( $room_id ) {
	return ! empty( ( (array) get_option( 'myc_e2pv', array() ) )[ (int) $room_id ] );
}

function myc_rest_e2pv( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || ! (int) $room['e2ee'] || ! ( current_user_can( 'manage_options' ) || ( 'channel' === $room['kind'] && 'owner' === myc_role( $room, $uid ) ) ) ) {
		return new WP_Error( 'myc_role', 'Náhľady v šifrovanej miestnosti zapína zakladateľ kanála alebo správca.', array( 'status' => 403 ) );
	}
	$m = (array) get_option( 'myc_e2pv', array() );
	if ( $req->get_param( 'on' ) ) {
		$m[ (int) $room['id'] ] = 1;
	} else {
		unset( $m[ (int) $room['id'] ] );
	}
	update_option( 'myc_e2pv', $m, false );
	myc_bump();
	return array( 'on' => myc_room_e2pv( (int) $room['id'] ) );
}

function myc_rest_preview_url( WP_REST_Request $req ) {
	$me   = get_current_user_id();
	$room = myc_room( (int) $req->get_param( 'room' ) );
	if ( ! $room || ! (int) $room['e2ee'] || ! myc_room_e2pv( (int) $room['id'] ) || ! myc_can_read( $room, $me ) ) {
		return new WP_Error( 'myc_pv', 'Náhľady tu nie sú zapnuté.', array( 'status' => 403 ) );
	}
	$items = array();
	foreach ( array_slice( array_unique( array_map( 'strval', (array) $req->get_param( 'urls' ) ) ), 0, 2 ) as $url ) {
		$url = rtrim( trim( $url ), '.,;:!?)' );
		if ( ! preg_match( '#^https?://[^\s<>"]+$#i', $url ) || strlen( $url ) > 2000 ) {
			continue;
		}
		if ( preg_match( '#^https?://([a-z0-9-]+\.)*hedlajner\.sk/wp-content/uploads/#i', $url ) || preg_match( '#^https://([a-z0-9-]+\.)*klipy\.com/\S+\.(gif|webp|mp4)(\?|$)#i', $url ) ) {
			continue;
		}
		$p = apply_filters( 'myc_pv_local', null, $url );
		if ( null === $p ) {
			$p = myc_pv_url( $url );
		}
		if ( $p ) {
			$items[] = $p;
		}
	}
	return array( 'items' => $items );
}

function myc_rest_preview( WP_REST_Request $req ) {
	global $wpdb;
	$id = (int) $req['id'];
	$c  = get_transient( 'myc_pv3_' . $id ); // v2: YouTube cez oEmbed (staré prázdne náhľady sa skúsia znova)
	$me = get_current_user_id();
	$m  = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $id ), ARRAY_A ); // phpcs:ignore
	$rm = $m ? myc_room( (int) $m['room_id'] ) : null;
	if ( ! $m || (int) ( $m['deleted'] ?? 0 ) || ! $rm || ! myc_can_read( $rm, $me ) || (int) $rm['e2ee'] ) {
		return new WP_Error( 'myc_pv', 'Správa neexistuje.', array( 'status' => 404 ) );
	}
	$fresh = $req->get_param( 'fresh' ) && current_user_can( 'manage_options' ); // správca: náhľad nanovo (diagnostika)
	if ( is_array( $c ) && ! $fresh && myc_pv_files_ok( $c ) ) {
		return array( 'items' => $c );
	}
	if ( $fresh ) {
		$GLOBALS['myc_pv_dbg'] = array();
	}
	$text = (string) ( myc_msg_out( $m, $me )['text'] ?? '' );
	preg_match_all( '#https?://[^\s<>"]+#i', $text, $mm );
	$items = array();
	foreach ( array_slice( array_unique( $mm[0] ), 0, 2 ) as $url ) {
		$url = rtrim( $url, '.,;:!?)' );
		if ( preg_match( '#^https?://([a-z0-9-]+\.)*hedlajner\.sk/wp-content/uploads/#i', $url ) || preg_match( '#^https://([a-z0-9-]+\.)*klipy\.com/\S+\.(gif|webp|mp4)(\?|$)#i', $url ) ) {
			continue; // vlastné obrázky a súbory chat ukazuje sám
		}
		if ( $fresh ) {
			delete_transient( 'myc_pvu2_' . md5( $url ) );
			delete_transient( 'myc_pv_rate' );
		}
		// vlastné odkazy iných doplnkov (napr. zdieľané video z My Downloader) – bez sťahovania stránky
		$p = apply_filters( 'myc_pv_local', null, $url );
		if ( null === $p ) {
			$p = myc_pv_url( $url );
		}
		if ( $p ) {
			$items[] = $p;
		}
	}
	set_transient( 'myc_pv3_' . $id, $items, $items ? 7 * DAY_IN_SECONDS : HOUR_IN_SECONDS );
	return $fresh ? array( 'items' => $items, 'dbg' => $GLOBALS['myc_pv_dbg'] ) : array( 'items' => $items );
}

/**
 * 1.0.44: je obrázok náhľadu ešte na disku? Upratovanie maže obrázky staršie ako 30 dní – náhľad, ktorý naň ukazuje
 * (napr. stále ten istý obrázok webu pri dennom vtipe), sa potom vytvorí znova, namiesto prázdneho rámčeka.
 */
function myc_pv_files_ok( $items ) {
	$u   = wp_upload_dir();
	$pre = $u['baseurl'] . '/my-chat-media/ext/';
	foreach ( (array) $items as $it ) {
		$img = is_array( $it ) ? (string) ( $it['img'] ?? '' ) : '';
		if ( $img && 0 === strpos( $img, $pre ) && ! is_file( $u['basedir'] . '/my-chat-media/ext/' . basename( $img ) ) ) {
			return false;
		}
	}
	return true;
}

/** Náhľad jednej adresy (cache 7 dní, aj neúspech – nech sa to neskúša stále dookola). */
function myc_pv_url( $url ) {
	$key = 'myc_pvu2_' . md5( $url );
	$c   = get_transient( $key );
	if ( false !== $c && ( ! $c || myc_pv_files_ok( array( $c ) ) ) ) {
		return $c ? $c : myc_pv_fallback( $url );
	}
	// najviac 120 nových sťahovaní za hodinu pre celý web
	$n = (int) get_transient( 'myc_pv_rate' );
	if ( $n > 120 ) {
		return null;
	}
	set_transient( 'myc_pv_rate', $n + 1, HOUR_IN_SECONDS );
	$out = myc_pv_fetch( $url );
	set_transient( $key, $out ? $out : 0, $out ? 7 * DAY_IN_SECONDS : DAY_IN_SECONDS );
	return $out ? $out : myc_pv_fallback( $url );
}

/**
 * 0.95.5: keď web automatické načítanie odmietne (napr. Alza – ochrana pred robotmi, 403), ukáže sa aspoň
 * jednoduchá karta: názov webu a názov z adresy (axagon-adsa-fp3-fastport3-d4256881.htm → Axagon adsa fp3 fastport3).
 */
function myc_pv_fallback( $url ) {
	if ( myc_pv_yt_id( $url ) ) {
		return null;
	}
	$p    = wp_parse_url( $url );
	$host = preg_replace( '/^www\./', '', strtolower( (string) ( $p['host'] ?? '' ) ) );
	if ( '' === $host ) {
		return null;
	}
	$seg = trim( (string) ( $p['path'] ?? '' ), '/' );
	$seg = '' === $seg ? '' : (string) substr( $seg, (int) strrpos( '/' . $seg, '/' ) );
	$seg = rawurldecode( preg_replace( '/\.(html?|php|aspx?)$/i', '', $seg ) );
	$seg = preg_replace( '/[-_](d|p|id)?\d{4,}$/i', '', $seg ); // koncové číslo produktu
	$seg = trim( preg_replace( '/[-_+]+/', ' ', $seg ) );
	if ( preg_match( '/^\d*$/', $seg ) || mb_strlen( $seg ) < 3 ) {
		$seg = '';
	}
	return array(
		'url'   => $url,
		'kind'  => 'page',
		'site'  => mb_substr( $host, 0, 60 ),
		'title' => '' !== $seg ? mb_substr( mb_strtoupper( mb_substr( $seg, 0, 1 ) ) . mb_substr( $seg, 1 ), 0, 140 ) : $host,
		'desc'  => '',
		'fb'    => 1,
	);
}

function myc_pv_get( $url ) {
	if ( ! wp_http_validate_url( $url ) ) {
		return null;
	}
	$r = wp_safe_remote_get( $url, array(
		'timeout'             => 7,
		'redirection'         => 4,
		'limit_response_size' => MYC_PV_MAX,
		'user-agent'          => 'Mozilla/5.0 (compatible; HedlajnerChat/1.0; +https://chat.hedlajner.sk/)',
		'headers'             => array( 'Accept-Language' => 'sk,cs;q=0.8,en;q=0.6' ),
	) );
	if ( isset( $GLOBALS['myc_pv_dbg'] ) ) {
		$GLOBALS['myc_pv_dbg'][] = $url . ' → ' . ( is_wp_error( $r ) ? $r->get_error_message() : wp_remote_retrieve_response_code( $r ) . ' ' . wp_remote_retrieve_header( $r, 'content-type' ) );
	}
	if ( is_wp_error( $r ) || 200 !== (int) wp_remote_retrieve_response_code( $r ) ) {
		return null;
	}
	return $r;
}

/** ID videa YouTube z odkazu (watch, youtu.be, shorts, live, embed), inak ''. */
function myc_pv_yt_id( $url ) {
	if ( preg_match( '#^https?://(?:www\.|m\.|music\.)?(?:youtube\.com/(?:watch\?(?:[^\s]*&)?v=|shorts/|live/|embed/)|youtu\.be/)([A-Za-z0-9_-]{11})#i', $url, $m ) ) {
		return $m[1];
	}
	return '';
}

/**
 * YouTube: stránka videa zo servera vráti len súhlas s cookies (bez názvu a obrázka), preto názov a kanál
 * cez oEmbed a náhľad z i.ytimg.com. Prehrávač sa načíta až po kliku (youtube-nocookie.com).
 */
function myc_pv_youtube( $url, $vid ) {
	$title = '';
	$ch    = '';
	$r     = myc_pv_get( 'https://www.youtube.com/oembed?format=json&url=' . rawurlencode( 'https://www.youtube.com/watch?v=' . $vid ) );
	if ( $r ) {
		$j     = json_decode( (string) wp_remote_retrieve_body( $r ), true );
		$title = is_array( $j ) ? (string) ( $j['title'] ?? '' ) : '';
		$ch    = is_array( $j ) ? (string) ( $j['author_name'] ?? '' ) : '';
	}
	$img = null;
	foreach ( array( 'maxresdefault', 'hqdefault' ) as $q ) {
		$ir = myc_pv_get( 'https://i.ytimg.com/vi/' . $vid . '/' . $q . '.jpg' );
		if ( $ir && 0 === strpos( strtolower( (string) wp_remote_retrieve_header( $ir, 'content-type' ) ), 'image/' ) ) {
			$img = myc_pv_store( (string) wp_remote_retrieve_body( $ir ) );
			if ( $img && $img['w'] > 200 ) {
				break;
			}
		}
	}
	if ( '' === $title && ! $img ) {
		return null;
	}
	$out = array(
		'url'   => $url,
		'kind'  => 'yt',
		'yt'    => $vid,
		'short' => false !== stripos( $url, '/shorts/' ),
		'site'  => 'YouTube',
		'title' => mb_substr( wp_strip_all_tags( $title ? $title : 'Video na YouTube' ), 0, 140 ),
		'desc'  => mb_substr( wp_strip_all_tags( $ch ), 0, 120 ),
	);
	return $img ? array_merge( $out, $img ) : $out;
}

function myc_pv_fetch( $url ) {
	$vid = myc_pv_yt_id( $url );
	if ( $vid ) {
		return myc_pv_youtube( $url, $vid );
	}
	$r = myc_pv_get( $url );
	if ( ! $r ) {
		return null;
	}
	$type = strtolower( (string) wp_remote_retrieve_header( $r, 'content-type' ) );
	$body = (string) wp_remote_retrieve_body( $r );
	$host = preg_replace( '/^www\./', '', (string) wp_parse_url( $url, PHP_URL_HOST ) );
	if ( 0 === strpos( $type, 'image/' ) ) {
		$img = myc_pv_store( $body );
		return $img ? array_merge( array( 'url' => $url, 'kind' => 'image', 'site' => $host ), $img ) : null;
	}
	if ( false === strpos( $type, 'html' ) ) {
		return null;
	}
	$h    = substr( $body, 0, 400000 );
	$meta = function ( $names ) use ( $h ) {
		foreach ( (array) $names as $n ) {
			if ( preg_match( '#<meta[^>]+(?:property|name)=["\']' . preg_quote( $n, '#' ) . '["\'][^>]*content=["\']([^"\']*)["\']#i', $h, $m ) || preg_match( '#<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' . preg_quote( $n, '#' ) . '["\']#i', $h, $m ) ) {
				return trim( html_entity_decode( $m[1], ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
			}
		}
		return '';
	};
	$title = $meta( array( 'og:title', 'twitter:title' ) );
	if ( '' === $title && preg_match( '#<title[^>]*>(.*?)</title>#is', $h, $tm ) ) {
		$title = trim( html_entity_decode( wp_strip_all_tags( $tm[1] ), ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
	}
	$desc = $meta( array( 'og:description', 'twitter:description', 'description' ) );
	$site = $meta( 'og:site_name' );
	$iurl = $meta( array( 'og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src' ) );
	$img  = null;
	if ( $iurl ) {
		$iurl = WP_Http::make_absolute_url( $iurl, $url );
		$ir   = myc_pv_get( $iurl );
		if ( $ir && 0 === strpos( strtolower( (string) wp_remote_retrieve_header( $ir, 'content-type' ) ), 'image/' ) ) {
			$img = myc_pv_store( (string) wp_remote_retrieve_body( $ir ) );
		}
	}
	if ( '' === $title && ! $img ) {
		return null;
	}
	// GIF stránky (Tenor, Giphy): ukázať priamo obrázok, nie kartu
	$gif  = $img && preg_match( '/(^|\.)(tenor\.com|giphy\.com|gfycat\.com)$/i', $host );
	$out  = array(
		'url'   => $url,
		'kind'  => $gif ? 'image' : 'page',
		'site'  => mb_substr( $site ? $site : $host, 0, 60 ),
		'title' => mb_substr( wp_strip_all_tags( $title ), 0, 140 ),
		'desc'  => mb_substr( wp_strip_all_tags( $desc ), 0, 240 ),
	);
	return $img ? array_merge( $out, $img ) : $out;
}

/** Uloží obrázok: overí typ, veľké JPG/PNG/WebP zmenší na 1280 px (a zahodí EXIF), GIF ostane (animácia). */
function myc_pv_store( $bin ) {
	$inf = $bin ? @getimagesizefromstring( $bin ) : false; // phpcs:ignore
	$ext = array( IMAGETYPE_GIF => 'gif', IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_WEBP => 'webp' );
	if ( ! $inf || ! isset( $ext[ $inf[2] ] ) || $inf[0] < 16 || $inf[1] < 16 || $inf[0] * $inf[1] > 40000000 ) {
		return null;
	}
	$u   = wp_upload_dir();
	$dir = $u['basedir'] . '/my-chat-media/ext';
	wp_mkdir_p( $dir );
	$name = md5( $bin ) . '.' . $ext[ $inf[2] ];
	$path = $dir . '/' . $name;
	$w    = (int) $inf[0];
	$h    = (int) $inf[1];
	if ( ! file_exists( $path ) ) {
		file_put_contents( $path, $bin ); // phpcs:ignore
		if ( IMAGETYPE_GIF !== $inf[2] ) {
			$ed = wp_get_image_editor( $path );
			if ( ! is_wp_error( $ed ) ) {
				if ( $w > 1280 || $h > 1280 ) {
					$ed->resize( 1280, 1280, false );
				}
				$ed->set_quality( 82 );
				$sv = $ed->save( $path );
				if ( ! is_wp_error( $sv ) ) {
					$w = (int) $sv['width'];
					$h = (int) $sv['height'];
				}
			}
		}
	} else {
		@touch( $path ); // phpcs:ignore – 1.0.44: používaný obrázok (napr. logo webu v každom dennom vtipe) upratovanie nezmaže
		$si = @getimagesize( $path ); // phpcs:ignore
		if ( $si ) {
			$w = (int) $si[0];
			$h = (int) $si[1];
		}
	}
	return array( 'img' => $u['baseurl'] . '/my-chat-media/ext/' . $name, 'w' => $w, 'h' => $h );
}
