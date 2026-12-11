<?php
/**
 * Pozývacia stránka chat.hedlajner.sk/vitaj (aj hedlajner.sk/my-chat/vitaj): čo je Hedlajner a jeho chat,
 * registrácia / prihlásenie s návratom do chatu, prihlásenému tlačidlo Otvoriť chat.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_welcome_url() {
	return myc_app_url() . 'vitaj';
}

function myc_render_welcome() {
	$chat  = myc_app_url();
	$web   = myc_main_url() . '/';
	$reg   = function_exists( 'my_users_login_page_url' ) ? my_users_login_page_url( array( 'tab' => 'register', 'redirect_to' => rawurlencode( $chat ) ) ) : wp_registration_url();
	$login = function_exists( 'my_users_login_page_url' ) ? my_users_login_page_url( array( 'redirect_to' => rawurlencode( $chat ) ) ) : wp_login_url( $chat );
	$guest = myc_vitaj_guest(); // 0.82.1: pozvánka s menom (?p=kód); 0.83.1: „Vitaj, Janko!“
	$in    = is_user_logged_in() && '' === $guest; // 0.83.1: s menom v odkaze je to vždy pozvánka (bez „Si prihlásený…“)
	$name  = $in ? wp_get_current_user()->display_name : '';
	$lead  = 'Čítaj, debatuj, hraj sa a spoznávaj nových ľudí. Čakáme na teba – a nestojí to ani cent.'; // 0.83.4
	$me    = $in ? get_current_user_id() : 0;
	$img   = function_exists( 'myc_day_image' ) ? myc_day_image() : array();
	$bg    = ! empty( $img['img'] ) ? $img['img'] : '';
	$icon  = content_url( 'uploads/branding/hedlajner-icon.png' );
	// kicker, nadpis, ikona, veta, šírka (zo 6 stĺpcov), zvýraznená
	$feat  = array(
		array( 'SPRÁVY', 'Čo sa deje', 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', 'Aktuálne správy zo Slovenska a zo sveta, počasie, udalosti a podujatia prehľadne na jednom mieste.', 3, true ),
		array( 'CHAT', 'Komunita', 'M4 5h16v11H8l-4 4z', 'Živé miestnosti a kanály, kde sa o dianí debatuje slobodne a v reálnom čase – bez cenzúry. Pomôžu ti viacerí AI asistenti a založiť si môžeš aj vlastný kanál.', 3, false ),
		array( 'NÁSTROJE', 'Užitočné veci', 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z', 'Internetové rádiá, ukladanie videí a vlastné úložisko – všetko v jednom účte.', 2, false ),
		array( 'BEZPEČNOSŤ', 'Súkromie na prvom mieste', 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z', 'Rozhovory aj hovory šifruje tvoj prehliadač – obsah nevidí ani náš server.', 2, false ),
		array( 'ZÁBAVA', 'Hry, súťaže a ankety', 'M9 9a5 5 0 1 0 0 10a5 5 0 1 0 0-10M17 4.8a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0-6.4', 'Zahraj si 3D snooker a ďalšie hry, zapoj sa do súťaží a hlasuj v anketách.', 2, false ),
	);
	nocache_headers();
	status_header( 200 );
	header( 'Content-Type: text/html; charset=utf-8' );
	?><!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title><?php echo '' !== $guest ? esc_html( 'Vitaj, ' . $guest . ' – pozvánka do Hedlajner' ) : 'Vitaj v Hedlajner – správy, chat, nástroje a zábava'; ?></title>
<?php if ( isset( $_GET['p'] ) ) : // phpcs:ignore ?><meta name="robots" content="noindex"><?php endif; ?>
<?php // 0.83.6: SEO a náhľad pri zdieľaní (Facebook, Discord, WhatsApp, X…) – vlastný obrázok 1200×630
$og_t   = 'Pridaj sa do komunity Hedlajner';
$og_d   = 'Pridaj sa do komunity Hedlajner – správy, počasie, chat s AI asistentmi, hry, súťaže a ankety na jednom mieste. Šifrované, bez cenzúry a zadarmo.';
$og_img = plugins_url( 'assets/vitaj-og.jpg', MYC_FILE ) . '?v=' . MYC_VERSION;
?>
<meta name="description" content="<?php echo esc_attr( $og_d ); ?>">
<link rel="canonical" href="<?php echo esc_url( myc_welcome_url() ); ?>">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Hedlajner">
<meta property="og:locale" content="sk_SK">
<meta property="og:title" content="<?php echo esc_attr( $og_t ); ?>">
<meta property="og:description" content="<?php echo esc_attr( $og_d ); ?>">
<meta property="og:url" content="<?php echo esc_url( myc_welcome_url() ); ?>">
<meta property="og:image" content="<?php echo esc_url( $og_img ); ?>">
<meta property="og:image:secure_url" content="<?php echo esc_url( $og_img ); ?>">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Pozvánka: Pridaj sa do komunity Hedlajner – správy, počasie, chat, hry, súťaže a ankety">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="<?php echo esc_attr( $og_t ); ?>">
<meta name="twitter:description" content="<?php echo esc_attr( $og_d ); ?>">
<meta name="twitter:image" content="<?php echo esc_url( $og_img ); ?>">
<script type="application/ld+json"><?php echo wp_json_encode( array( '@context' => 'https://schema.org', '@type' => 'WebPage', 'name' => $og_t, 'description' => $og_d, 'url' => myc_welcome_url(), 'inLanguage' => 'sk', 'image' => $og_img, 'isPartOf' => array( '@type' => 'WebSite', 'name' => 'Hedlajner', 'url' => $web ) ), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ); ?></script>
<meta name="theme-color" content="#0b0b0d">
<link rel="icon" href="<?php echo esc_url( $icon ); ?>">
<style>
:root{--bg:#0b0b0d;--card:#141417;--line:#2a2a30;--text:#ececef;--dim:#a6a6ae;--acc:#e5243b;--acc2:#5fd3e6}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:"Plus Jakarta Sans",Inter,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.55}
a{color:var(--acc2)}
.hero{position:relative;display:flex;align-items:center;padding:64px 16px 24px;overflow:hidden}
.hero .ph{position:absolute;inset:0;background-size:cover;background-position:center;opacity:.28;filter:saturate(.8)}
.hero:after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,11,13,.35),var(--bg) 92%)}
.in{position:relative;z-index:1;max-width:1040px;margin:0 auto;width:100%}
.brand{display:inline-block;line-height:0}
.brand img{width:240px;max-width:70vw;height:auto;filter:drop-shadow(0 0 1px rgba(255,255,255,.55)) drop-shadow(0 0 10px rgba(255,255,255,.28))}
h1{font-size:clamp(34px,6vw,62px);line-height:1.05;margin:18px 0 14px;letter-spacing:-1px}
.lead{font-size:clamp(18px,2.4vw,23px);color:#d9d9de;max-width:720px;margin:0 0 10px}
.sub{color:var(--dim);max-width:680px;margin:0 0 28px}
.cta{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:50px;padding:0 24px;border-radius:14px;font-weight:700;font-size:16px;text-decoration:none;border:1px solid transparent}
.btn.p{background:var(--acc);color:#fff;box-shadow:0 10px 30px -10px rgba(229,36,59,.7)}
.btn.p:hover{filter:brightness(1.08)}
.btn.s{background:rgba(255,255,255,.06);color:var(--text);border-color:var(--line)}
.btn.s:hover{background:rgba(255,255,255,.1)}
.hi{color:var(--dim);margin:20px 0 14px}
.note{margin:22px 0 4px;max-width:720px;position:relative;background:rgba(20,20,23,.72);border:1px solid #2c1a1e;border-radius:18px;padding:20px 22px 18px 26px;box-shadow:0 18px 40px -26px rgba(229,36,59,.6);backdrop-filter:blur(6px)}
.note:before{content:"";position:absolute;left:0;top:18px;bottom:18px;width:3px;border-radius:2px;background:var(--acc)}
.note q{display:block;quotes:"„" "“";font-size:18px;line-height:1.55;color:#ececef;white-space:pre-line;word-break:break-word}
.note .by{display:flex;align-items:center;gap:10px;margin-top:12px;color:var(--dim);font-size:14px}
.note .by img{width:28px;height:28px;border-radius:50%;object-fit:cover}
.note .ed{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:14px}
.note button,.note .lnk{font:inherit;font-size:13px;min-height:36px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:rgba(255,255,255,.06);color:var(--text);cursor:pointer}
.note button.p{background:var(--acc);border-color:var(--acc);color:#fff;font-weight:700}
.note textarea{width:100%;min-height:96px;margin-top:4px;background:#0f0f12;color:var(--text);border:1px solid var(--line);border-radius:12px;padding:12px;font:inherit;font-size:16px;resize:vertical}
.note .lnk{display:inline-flex;align-items:center;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:text;user-select:all}
.note .msg{font-size:13px;color:var(--dim)}
.note label{font-size:13px;color:var(--dim);display:inline-flex;gap:6px;align-items:center}
section{padding:40px 16px}
h2{font-size:clamp(24px,3.4vw,32px);margin:0 0 20px;letter-spacing:-.4px}
.kick{font-size:13px;font-weight:800;letter-spacing:3px;color:var(--acc);margin:0 0 8px}
.tiles{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:16px}
.tile{position:relative;overflow:hidden;border-radius:22px;padding:26px 28px;min-height:210px;display:flex;flex-direction:column;justify-content:flex-end;gap:8px;background:#141417;border:1px solid #26262c;transition:transform .2s,border-color .2s}
.tile:hover{transform:translateY(-3px);border-color:#3a1c22}
.tile.s3{grid-column:span 3}.tile.s2{grid-column:span 2}
.tile .mk{position:absolute;right:-24px;top:-20px;width:170px;height:170px;color:rgba(229,36,59,.13)}
.tile .k{position:relative;font-size:11px;font-weight:800;letter-spacing:2.5px;color:var(--acc)}
.tile h3{position:relative;margin:0;font-size:24px;font-weight:800;letter-spacing:-.3px}
.tile p{position:relative;margin:0;font-size:15px;line-height:1.55;color:var(--dim);max-width:460px}
.tile.hot{background:linear-gradient(135deg,var(--acc) 0%,#8f1222 100%);border-color:var(--acc);color:#fff}
.tile.hot .mk{color:rgba(255,255,255,.16)}.tile.hot .k{color:rgba(255,255,255,.85)}.tile.hot p{color:rgba(255,255,255,.92)}
@media (max-width:900px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.tile.s3,.tile.s2{grid-column:span 1}.tile.hot{grid-column:span 2}}
@media (max-width:560px){.tiles{grid-template-columns:minmax(0,1fr)}.tile.hot{grid-column:span 1}.tile{min-height:170px}}
.steps{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px;counter-reset:s}
.step{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 20px 20px 64px;position:relative;counter-increment:s}
.step:before{content:counter(s);position:absolute;left:18px;top:18px;width:32px;height:32px;border-radius:50%;background:var(--acc);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center}
.step h3{margin:0 0 4px;font-size:17px}.step p{margin:0;color:var(--dim);font-size:15px}
.end{text-align:center;padding:48px 16px 56px}
.end .cta{justify-content:center}
footer{border-top:1px solid var(--line);padding:22px 16px 30px;color:#8b8b93;font-size:13px;text-align:center}
footer a{color:#a6a6ae}
.two{display:grid;grid-template-columns:1.15fr .85fr;gap:40px;align-items:center}.two h1{font-size:clamp(34px,4.6vw,54px)}
.panel{background:rgba(16,16,19,.8);backdrop-filter:blur(8px);border:1px solid var(--line);border-radius:24px;padding:24px 26px}.panel h3{margin:0 0 12px;font-size:14px;letter-spacing:3px;text-transform:uppercase;color:var(--acc)}
.panel ul{list-style:none;margin:0;padding:0}.panel li{display:flex;gap:12px;align-items:center;padding:9px 0;border-bottom:1px solid #222228;font-size:16px;font-weight:600}.panel li b{flex:none;width:34px;height:34px;border-radius:10px;background:rgba(255,255,255,.06);display:flex;align-items:center;justify-content:center;font-weight:400}
.panel .foot{display:flex;flex-wrap:wrap;gap:12px;margin-top:14px;font-size:13px;color:#9fe3b0;font-weight:700}
@media (max-width:900px){.two{grid-template-columns:1fr;gap:28px}}
.hello{margin:0 0 6px;font-size:clamp(26px,4.4vw,40px);font-weight:800;color:var(--acc)}
.gen{max-width:520px;margin:0 auto 14px;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.gen label{display:block;font-size:13px;color:var(--dim);margin-bottom:6px}
.gen .row{display:flex;gap:8px;flex-wrap:wrap}
.gen input{flex:1;min-width:160px;background:#0f0f12;color:var(--text);border:1px solid var(--line);border-radius:10px;padding:9px 12px;font:inherit}
.gen button{background:var(--acc);color:#fff;border:0;border-radius:10px;padding:9px 14px;font:inherit;font-weight:700;cursor:pointer}
.gen button.s{background:#26262c}
.gen .out{margin-top:10px;font-size:14px;word-break:break-all}
.gen .msg{color:var(--dim);font-size:13px;margin-top:6px}
.genlink{background:none;border:0;color:#8b8b93;font:inherit;font-size:12px;text-decoration:underline;cursor:pointer;padding:0;margin-bottom:10px}
.credit{position:absolute;right:max(16px,calc((100% - 1040px) / 2));top:18px;z-index:1;font-size:11px;color:#8b8b93;max-width:60%;text-align:right}
@media (max-width:560px){.btn{width:100%}.hero{min-height:auto;padding-top:40px;padding-bottom:96px}.credit{top:auto;bottom:10px;left:16px;right:16px;max-width:none;text-align:left}}
</style>
</head>
<body>
<header class="hero">
	<?php if ( $bg ) : ?><div class="ph" style="background-image:url('<?php echo esc_url( $bg ); ?>')" aria-hidden="true"></div><?php endif; ?>
	<div class="in">
		<div class="two"><div><?php // 0.83.3: rozloženie D – vľavo pozdrav a tlačidlá, vpravo „Čo ťa čaká“ ?>
		<a class="brand" href="<?php echo esc_url( $web ); ?>"><img src="<?php echo esc_url( content_url( 'uploads/branding/hedlajner-logo-300x67.png' ) ); ?>" width="300" height="67" alt="Hedlajner"></a>
		<?php // 0.82.1: rámik s textom pozývajúceho a odkazom ?od= odstránený (Robo 18. 11. 2026) – pozvánka s menom je dole. ?>
		<p class="hello"><?php echo '' !== $guest ? 'Vitaj, ' . esc_html( $guest ) . '!' : 'Vitaj!'; ?></p>
		<h1>Pridaj sa do komunity Hedlajner</h1>
		<p class="lead"><?php echo esc_html( $lead ); ?></p>
		<?php if ( $in ) : ?>
			<p class="hi">Si prihlásený ako <strong><?php echo esc_html( $name ); ?></strong>.</p>
			<div class="cta"><a class="btn p" href="<?php echo esc_url( $chat ); ?>">Otvoriť chat</a><a class="btn s" href="<?php echo esc_url( $web ); ?>">Čítať správy</a></div>
		<?php else : ?>
			<div class="cta"><a class="btn p" href="<?php echo esc_url( $reg ); ?>">Zaregistrovať sa zadarmo</a><a class="btn s" href="<?php echo esc_url( $login ); ?>">Už mám účet – prihlásiť sa</a></div>
		<?php endif; ?>
		</div>
		<aside class="panel"><h3>Čo ťa čaká</h3><ul>
			<li><b>📰</b>Správy zo Slovenska a zo sveta</li>
			<li><b>⛅</b>Počasie a udalosti</li>
			<li><b>💬</b>Chat a vlastné kanály</li>
			<li><b>🤖</b>Viacerí AI asistenti</li>
			<li><b>🛠️</b>Rádiá, videá, úložisko</li>
			<li><b>🎱</b>Hry, súťaže a ankety</li>
		</ul><div class="foot"><span>🔒 Šifrované</span><span>🗣️ Bez cenzúry</span><span>💸 Zadarmo</span></div></aside>
		</div>
	</div>
	<?php if ( $bg && ! empty( $img['title'] ) ) : ?><div class="credit">Obrázok dňa: <?php echo esc_html( $img['title'] ); ?><?php echo ! empty( $img['author'] ) ? ' · ' . esc_html( wp_strip_all_tags( $img['author'] ) ) : ''; ?><?php echo ! empty( $img['license'] ) ? ' · ' . esc_html( wp_strip_all_tags( $img['license'] ) ) : ''; ?><?php echo ! empty( $img['source'] ) ? ' · ' . esc_html( $img['source'] ) : ''; ?></div><?php endif; ?>
</header>
<main>
<section><div class="in">
	<p class="kick">ČO ŤA ČAKÁ</p>
	<h2>Všetko v jednom</h2>
	<div class="tiles">
		<?php foreach ( $feat as $f ) : ?>
		<div class="tile s<?php echo (int) $f[4]; ?><?php echo $f[5] ? ' hot' : ''; ?>"><svg class="mk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="<?php echo esc_attr( $f[2] ); ?>"/></svg><span class="k"><?php echo esc_html( $f[0] ); ?></span><h3><?php echo esc_html( $f[1] ); ?></h3><p><?php echo esc_html( $f[3] ); ?></p></div>
		<?php endforeach; ?>
	</div>
</div></section>
<section><div class="in">
	<h2>Ako začať</h2>
	<div class="steps">
		<div class="step"><h3>Zaregistruj sa</h3><p>Cez Google<?php echo function_exists( 'my_users_fb_ready' ) && my_users_fb_ready() ? ', Facebook' : ''; ?> alebo e-mail – za pár sekúnd.</p></div>
		<div class="step"><h3>Otvor chat</h3><p>Chat sa ti otvorí sám. Pozdrav ostatných v miestnosti Hlavná.</p></div>
		<div class="step"><h3>Pridaj si ho na plochu</h3><p>V mobile ho pridaj na plochu – funguje ako aplikácia.</p></div>
	</div>
</div></section>
<div class="end">
	<h2>Tak čo, pridáš sa?</h2>
	<p class="sub" style="margin:0 auto 22px">Registrácia aj všetko ostatné je zadarmo.</p>
	<div class="cta">
		<?php if ( $in ) : ?>
			<a class="btn p" href="<?php echo esc_url( $chat ); ?>">Otvoriť chat</a>
		<?php else : ?>
			<a class="btn p" href="<?php echo esc_url( $reg ); ?>">Zaregistrovať sa zadarmo</a><a class="btn s" href="<?php echo esc_url( $login ); ?>">Prihlásiť sa</a>
		<?php endif; ?>
	</div>
</div>
</main>
<footer>
	<?php if ( $me && empty( get_user_meta( $me, 'myc_ban', true ) ) ) : ?>
	<button type="button" class="genlink" id="gen-open">Vygenerovať odkaz s menom</button>
	<div class="gen" id="gen" hidden>
		<label for="gen-name">Meno toho, koho pozývaš – pozvánka ho privíta „Ahoj …!“. V odkaze meno nevidno.</label>
		<div class="row"><input type="text" id="gen-name" maxlength="40" placeholder="Napr. Janko" autocomplete="off"><button type="button" id="gen-go">Vygenerovať</button></div>
		<div class="out" id="gen-out" hidden><span id="gen-url"></span> <button type="button" class="s" id="gen-copy">Kopírovať odkaz</button></div>
		<div class="msg" id="gen-msg"></div>
	</div>
	<br>
	<?php endif; ?>
	<a href="<?php echo esc_url( $web ); ?>">hedlajner.sk</a> · <a href="<?php echo esc_url( $chat ); ?>"><?php echo esc_html( preg_replace( '#^https?://#', '', untrailingslashit( $chat ) ) ); ?></a> · <a href="<?php echo esc_url( $web . 'zasady-ochrany-osobnych-udajov/' ); ?>">Ochrana osobných údajov</a><br>
	Aveyona, s. r. o., prevádzkovateľ hedlajner.sk
</footer>
<script>
// 0.82.1: parametre odkazu (?p=, ?od=, ?text=) sa po otvorení z adresy vymažú
try { if (location.search) { history.replaceState(null, '', location.pathname + location.hash); } } catch (e) {}
</script>
<?php if ( $me ) : ?>
<script>
(function () {
	var g = function (i) { return document.getElementById(i); };
	var op = g('gen-open');
	if (!op) { return; }
	op.addEventListener('click', function () { g('gen').hidden = !g('gen').hidden; if (!g('gen').hidden) { g('gen-name').focus(); } });
	var make = function () {
		var n = g('gen-name').value.trim();
		if (!n) { g('gen-msg').textContent = 'Napíš meno.'; return; }
		g('gen-msg').textContent = 'Vytváram odkaz…'; g('gen-go').disabled = true;
		fetch('/wp-json/my-chat/v1/vitaj-name', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': <?php echo wp_json_encode( wp_create_nonce( 'wp_rest' ) ); ?> }, body: JSON.stringify({ name: n }) })
			.then(function (r) { return r.json(); })
			.then(function (j) {
				g('gen-go').disabled = false;
				if (!j || !j.ok) { g('gen-msg').textContent = (j && j.message) || 'Odkaz sa nepodarilo vytvoriť.'; return; }
				g('gen-url').textContent = j.url; g('gen-out').hidden = false; g('gen-copy').textContent = 'Kopírovať odkaz';
				g('gen-msg').textContent = 'Odkaz pre „' + j.name + '“ je hotový a platí natrvalo.';
			})
			.catch(function () { g('gen-go').disabled = false; g('gen-msg').textContent = 'Odkaz sa nepodarilo vytvoriť.'; });
	};
	g('gen-go').addEventListener('click', make);
	g('gen-name').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); make(); } });
	g('gen-copy').addEventListener('click', function () {
		navigator.clipboard.writeText(g('gen-url').textContent).then(function () { g('gen-copy').textContent = 'Skopírované ✓'; });
	});
})();
</script>
<?php endif; ?>
<?php do_action( 'my_stats_beacon', 'vitaj' ); // My Stats 2.9.0: návštevnosť tejto časti webu ?>
</body>
</html>
	<?php
}

/**
 * Text odkazu na pozývacej stránke: ?text= (len text, bez mena), ?od=<adresa profilu> (uložený text toho
 * používateľa s jeho menom), inak text prihláseného používateľa, inak predvolený text stránky.
 */
function myc_vitaj_clean( $t ) {
	$t = sanitize_textarea_field( (string) $t );
	$t = preg_replace( '#(https?://|www\.)\S+#iu', '', $t ); // bez odkazov
	$t = preg_replace( "/\n{3,}/", "\n\n", trim( $t ) );
	return mb_substr( $t, 0, 280 );
}

/** Meno pozvaného z kódu ?p= (0.82.1), inak ''. Kód je náhodný, meno je len na serveri. */
function myc_vitaj_guest() {
	if ( empty( $_GET['p'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
		return '';
	}
	$code = preg_replace( '/[^A-Za-z0-9]/', '', (string) wp_unslash( $_GET['p'] ) ); // phpcs:ignore
	if ( strlen( $code ) < 8 || strlen( $code ) > 16 ) {
		return '';
	}
	$row = get_option( 'myc_vitaj_p_' . $code );
	return is_array( $row ) && ! empty( $row['name'] ) ? (string) $row['name'] : '';
}

function myc_vitaj_note() {
	$out = array( 'text' => '', 'uid' => 0 );
	if ( isset( $_GET['text'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
		$out['text'] = myc_vitaj_clean( wp_unslash( $_GET['text'] ) ); // phpcs:ignore
		return $out;
	}
	if ( isset( $_GET['od'] ) && function_exists( 'myc_handle_user' ) ) { // phpcs:ignore
		$uid = myc_handle_user( sanitize_key( wp_unslash( $_GET['od'] ) ) ); // phpcs:ignore
		if ( $uid && ! get_user_meta( $uid, 'myc_ban', true ) ) {
			$t = (string) get_user_meta( $uid, 'myc_vitaj_text', true );
			$out['uid']  = $uid;
			$out['text'] = '' !== $t ? $t : myc_name( $uid ) . ' ťa pozýva na Hedlajner.';
			return $out;
		}
	}
	if ( is_user_logged_in() ) {
		$t = (string) get_user_meta( get_current_user_id(), 'myc_vitaj_text', true );
		if ( '' !== $t ) {
			return array( 'text' => $t, 'uid' => get_current_user_id() );
		}
	}
	$out['text'] = (string) get_option( 'myc_vitaj_text', 'Vitaj na chate Hedlajner, neváhaj sa zapojiť do diskusie…' );
	return $out;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/vitaj', array(
		'methods'             => 'POST',
		'permission_callback' => function () {
			return is_user_logged_in() && ! get_user_meta( get_current_user_id(), 'myc_ban', true );
		},
		'callback'            => function ( WP_REST_Request $r ) {
			$uid = get_current_user_id();
			$t   = myc_vitaj_clean( $r->get_param( 'text' ) );
			$k   = 'myc_vitaj_rl_' . $uid;
			if ( (int) get_transient( $k ) >= 20 ) {
				return array( 'ok' => false, 'message' => 'Príliš veľa zmien, skús to o chvíľu.' );
			}
			set_transient( $k, (int) get_transient( $k ) + 1, HOUR_IN_SECONDS );
			if ( function_exists( 'myc_filter' ) ) {
				$t = (string) myc_filter( $t ); // filter slov ako v chate
			}
			'' === $t ? delete_user_meta( $uid, 'myc_vitaj_text' ) : update_user_meta( $uid, 'myc_vitaj_text', $t );
			if ( $r->get_param( 'site' ) && current_user_can( 'manage_options' ) ) {
				update_option( 'myc_vitaj_text', $t, false );
			}
			return array( 'ok' => true, 'text' => $t );
		},
	) );

	// 0.82.1: odkaz s menom pozvaného – náhodný kód, meno uložené na serveri, platí natrvalo
	register_rest_route( 'my-chat/v1', '/vitaj-name', array(
		'methods'             => 'POST',
		'permission_callback' => function () {
			return is_user_logged_in() && ! get_user_meta( get_current_user_id(), 'myc_ban', true );
		},
		'callback'            => function ( WP_REST_Request $r ) {
			$uid  = get_current_user_id();
			$name = sanitize_text_field( (string) $r->get_param( 'name' ) );
			$name = trim( preg_replace( '#(https?://|www\.)\S+#iu', '', $name ) );
			$name = trim( mb_substr( $name, 0, 40 ) );
			if ( function_exists( 'myc_filter' ) ) {
				$name = trim( (string) myc_filter( $name ) );
			}
			if ( '' === $name ) {
				return array( 'ok' => false, 'message' => 'Napíš meno.' );
			}
			$k = 'myc_vitaj_prl_' . $uid;
			if ( (int) get_transient( $k ) >= 30 ) {
				return array( 'ok' => false, 'message' => 'Dnes si už vytvoril veľa odkazov, skús to zajtra.' );
			}
			set_transient( $k, (int) get_transient( $k ) + 1, DAY_IN_SECONDS );
			do {
				$code = wp_generate_password( 10, false, false );
			} while ( false !== get_option( 'myc_vitaj_p_' . $code, false ) );
			add_option( 'myc_vitaj_p_' . $code, array( 'name' => $name, 'uid' => $uid, 't' => time() ), '', false );
			return array( 'ok' => true, 'name' => $name, 'url' => myc_welcome_url() . '?p=' . $code );
		},
	) );
} );
