# My Chat – jadro a nadstavby (architektúra)

Od verzie 1.0.30 sa My Chat delí na dve vrstvy:

1. **Jadro My Chat** – spoločný základ pre všetky weby: prenos textu, kamery, zvuku a obrazovky, prepojenie so serverom na Hetzneri (LiveKit, Centrifugo), uloženie a šifrovanie správ, oprávnenia a REST API `my-chat/v1`.
2. **Nadstavba (UI)** – vlastné rozhranie konkrétneho webu. Jadro nepozná vzhľad ani značku webu.

| Web | Nadstavba (UI) | Čo používa z jadra |
|---|---|---|
| hedlajner.sk / chat.hedlajner.sk | **Hedlajner Chat** (dnešné `assets/chat.js`, `chat.css`, `app.css`, PWA, uvítacia stránka) | všetko |
| cestakvedomiu.sk | **My Meet** (samostatný doplnok) | text, kamera, zvuk, hovory cez LiveKit, prepojenie s Hetznerom |

Platí pravidlo: **jadro sa vyvíja len v tomto repozitári**, nadstavba sa doň nepíše. Nadstavba volá jadro cez REST API, PHP funkcie a filtre, nikdy nemení súbory jadra.

## My Meet (nadstavba pre cestakvedomiu.sk)

- Voliteľný doplnok nad My Chat, vlastný repozitár (zatiaľ nezaložený).
- Úloha: organizovanie stretnutí (rozhovorov), ktoré si klient zarezervoval (doplnok My Reservations). V dohodnutom čase vznikne súkromná miestnosť pre klienta a poradcu s textom, kamerou a zvukom.
- Celé UI je vlastné: okno stretnutia, ovládanie kamery a mikrofónu, chat stretnutia, čakáreň. Nepoužíva `assets/chat.js` ani bublinu.
- Účty: zákaznícke účty z My Reservations (stránka `/moj-ucet/`), nie My Users.
- Nič sa nenahráva.
- My Chat volá My Meet len cez `function_exists()` / filtre (rovnako ako ostatné voliteľné doplnky), My Meet volá My Chat cez API jadra nižšie.

## Čo patrí do jadra a čo do UI

**Jadro** (zostáva v My Chat, spoločné):

- `db.php`, `crypto.php` – tabuľky, šifrovanie správ,
- `channels.php`, `rest.php`, `threads.php`, `pins.php`, `search.php`, `mentions.php`, `polls.php`, `events.php` – miestnosti, správy, oprávnenia, REST,
- `live.php` – synchronizácia (zvonček `live.json`, websocket Centrifugo),
- `voice.php` – LiveKit: tokeny hovoru (`/voice/token`), kľúče šifrovania hovoru (`/voice/keys`), vyzváňanie (`/voice/ring`), ukončenie a vyhodenie z hovoru,
- `push.php` – Web Push (VAPID),
- `spam.php`, `automod.php`, `ban.php`, `newbie.php` – ochrana a moderovanie,
- klientske knižnice `assets/livekit-client.*`, `assets/blur/`, `assets/rnnoise/`.

**UI Hedlajner** (presunie sa do nadstavby / stane sa voliteľnou súčasťou):

- `frontend.php` (bublina), `app.php` (aplikácia na celú stránku, subdoména chat.), `pwa.php`, `welcome.php`, `invite.php`, `onair.php`, `obs-page.php`, `topic.php`, `jokes.php`, `wizard-steps.php`, `members.php`,
- `assets/chat.js`, `assets/chat.css`, `assets/app.css`, `assets/logo-*.png`, `assets/icons/`, `assets/vitaj-og.jpg`,
- predvolené miestnosti v `db.php` (Hedlajner, Snooker…).

## Zmeny v jadre, ktoré treba urobiť (pre projekt Hedlajner)

Tieto úpravy robí projekt Hedlajner v tomto repozitári. Správanie na hedlajner.sk sa nesmie zmeniť – predvolené hodnoty zostávajú „Hedlajner“.

1. **Režim „len jadro“** – konštanta alebo filter `myc_ui` (`'hedlajner'` predvolene, `'none'` pre nadstavby). Pri `'none'` sa nenačítajú súbory UI (bublina, aplikácia `/my-chat`, subdoména, PWA, uvítacia stránka, pozvánky, OBS) a nevytvoria sa predvolené miestnosti Hedlajner/Snooker.
2. **Značka webu ako nastavenie** – názov (`Hedlajner`, `Hedlajner Chat`), logo, ikony PWA, odosielateľ e-mailov a texty s `hedlajner.sk` brať z funkcie `myc_brand()` s filtrom `myc_brand` (predvolene Hedlajner). Týka sa `frontend.php` (logo), `pwa.php`, `invite.php`, `events.php`, `welcome.php`, `newbie.php` (povolené domény), `members.php`.
3. **Prihlásenie a účty bez My Users** – `myc_login_url()` s filtrom `myc_login_url`; úrovne a oprávnenia s filtrom (napr. `myc_user_can_write`), aby nadstavba mohla použiť vlastné účty (My Reservations).
4. **API pre nadstavby** – stabilné PHP funkcie, na ktoré sa môže nadstavba spoliehať:
   - vytvorenie a zrušenie súkromnej miestnosti pre zoznam používateľov (napr. `myc_api_room_create( $args )`, `myc_api_room_delete( $id )`),
   - pridanie a odobratie člena,
   - token hovoru LiveKit pre používateľa a miestnosť (dnes len cez REST `/voice/token`),
   - odoslanie systémovej správy do miestnosti.
   Funkcie sa označia v kóde komentárom `@api` a pri zmene sa zachová spätná kompatibilita.
5. **Nastavenia servera (Hetzner)** – adresa, kľúč a tajomstvo LiveKit a Centrifugo: ak je zapnutý doplnok My API Keys, čítať najprv `my_api_key( 'hetzner', … )` / `my_api_key( 'livekit', … )` (cez `function_exists()`), inak doterajšie nastavenia My Chat.
6. **Klient jadra (JS)** – oddeliť z `assets/chat.js` vrstvu bez UI (REST volania, synchronizácia, pripojenie hovoru LiveKit, šifrovanie) do samostatného súboru, napr. `assets/core.js` (`window.MyChatCore`), ktorý použije Hedlajner UI aj My Meet.

Postup: body 1–3 a 5 sa dajú spraviť bez zmeny správania na Hedlajneri, body 4 a 6 postupne. Každý krok = nová verzia a riadok v `includes/roadmap.php`.

## Pravidlá pre nadstavby

- Nemeniť súbory My Chat; všetko cez API, filtre a REST.
- Overiť prítomnosť jadra: `if ( ! defined( 'MYC_VERSION' ) ) return;` a minimálnu verziu cez `version_compare()`.
- Kľúče a heslá nikdy v repozitári – v nastaveniach WordPressu alebo v My API Keys.
