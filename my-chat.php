<?php
/**
 * Plugin Name: My Chat
 * Description: Chat pre celý web: bublina vpravo dole na každej stránke, verejné miestnosti (Všeobecné a Snooker), hostia čítajú, prihlásení píšu. Správy sú na serveri uložené zašifrované a po 24 hodinách sa samy zmažú. Využijú ho aj hry My Snooker a My Rooms. Plán vývoja je v administrácii (My Chat).
 * Version: 1.0.82
 * Author: Aveyona
 * Text Domain: my-chat
 * Requires PHP: 7.4
 * License: MIT
 * License URI: https://opensource.org/licenses/MIT
 * Plugin URI: https://github.com/Aveyona/my-chat
 * Update URI: false
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_VERSION = '1.0.82';
define( 'MYC_DIR', plugin_dir_path( __FILE__ ) );
define( 'MYC_URL', plugin_dir_url( __FILE__ ) );
define( 'MYC_FILE', __FILE__ );

require_once MYC_DIR . 'includes/core.php'; // 1.0.31: režim jadra (myc_ui) a značka webu
require_once MYC_DIR . 'includes/db.php';
require_once MYC_DIR . 'includes/crypto.php';
require_once MYC_DIR . 'includes/settings.php';
require_once MYC_DIR . 'includes/prefs.php';
require_once MYC_DIR . 'includes/channels.php';
require_once MYC_DIR . 'includes/live.php';
require_once MYC_DIR . 'includes/voice.php';
require_once MYC_DIR . 'includes/sounds.php';
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/pwa.php';
}
require_once MYC_DIR . 'includes/push.php';
require_once MYC_DIR . 'includes/rest.php';
require_once MYC_DIR . 'includes/emoji.php';
require_once MYC_DIR . 'includes/preview.php';
require_once MYC_DIR . 'includes/spam.php';
require_once MYC_DIR . 'includes/automod.php';
require_once MYC_DIR . 'includes/joinreq.php';
require_once MYC_DIR . 'includes/search.php';
require_once MYC_DIR . 'includes/pins.php';
require_once MYC_DIR . 'includes/mydata.php';
require_once MYC_DIR . 'includes/e2ebackup.php';
require_once MYC_DIR . 'includes/mentions.php';
require_once MYC_DIR . 'includes/threads.php';
require_once MYC_DIR . 'includes/polls.php';
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/topic.php';
}
require_once MYC_DIR . 'includes/gifs.php';
require_once MYC_DIR . 'includes/events.php';
require_once MYC_DIR . 'includes/newbie.php';
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/onair.php';
}
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/jokes.php';
}
require_once MYC_DIR . 'includes/ban.php';
require_once MYC_DIR . 'includes/members.php';
require_once MYC_DIR . 'includes/announce.php';
require_once MYC_DIR . 'includes/frontend.php';
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/app.php';
}
require_once MYC_DIR . 'includes/zrusenie.php'; // 1.0.79: zrušenie účtu
require_once MYC_DIR . 'includes/api.php'; // 1.0.31: API jadra pre nadstavby
require_once MYC_DIR . 'includes/roadmap.php';
require_once MYC_DIR . 'includes/admin.php';
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/invite.php';
}
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/welcome.php';
}
if ( myc_ui_full() ) { // rozhranie Hedlajner (v režime jadra sa nenačíta)
	require_once MYC_DIR . 'includes/wizard-steps.php';
}

register_activation_hook( __FILE__, 'myc_install' );
register_deactivation_hook( __FILE__, function () {
	wp_clear_scheduled_hook( 'myc_cleanup' );
} );
