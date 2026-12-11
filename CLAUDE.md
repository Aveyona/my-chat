# My Chat – pokyny pre vývoj

- Komunikácia s majiteľom (Aveyona) vždy po slovensky; README, dokumentácia a texty v chate po slovensky.
- Tento repozitár (Aveyona/my-chat, verejný, licencia MIT) je **hlavný zdroj** My Chatu. Doplnok sa upravuje len tu, nie v Aveyona/hedlajner-my.
- Pri každej zmene: zvýšiť verziu (hlavička `Version` aj `MYC_VERSION` v `my-chat.php`, číslo vždy znova načítať po `git pull --rebase` – pracuje viac sedení naraz) a pridať riadok do `includes/roadmap.php`. Pomocník k chatu je v hedlajner-my (`plugins/my-help/includes/docs/my-chat.php`, zvýšiť `MYHELP_VERSION`).
- Po commite sa zmena prenesie do hedlajner-my nástrojom `tools/sync-my-chat.sh` (priečinok `plugins/my-chat`) a odtiaľ nahrá na hosting. Otestované zmeny sa na web nahrávajú hneď, bez čakania na súhlas; len rýchle kontroly.
- Plán a história projektu sú v My Notes v poznámke „Plán: My Chat“ – priebežne ju aktualizovať.
- Repozitár je verejný: nesmú sem ísť heslá, kľúče, osobné e-maily, IP adresy serverov ani údaje z účtovníctva. Kľúče sú v nastaveniach WordPressu a vo `wp-config.php`.
- Doplnky My Users, My Rooms, My Hermes, My Downloader a My Snooker sú voliteľné – volať ich len cez `function_exists()`.
