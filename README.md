# FloatWars · Beta 1.9

![Wersja Beta 1.9](https://img.shields.io/badge/wersja-Beta%201.9-e8aa3b)
![Sterowanie na komputerze i telefonie](https://img.shields.io/badge/sterowanie-komputer%20%2F%20telefon-3178c6)
[![Wdrożenie GitHub Pages](https://github.com/sas13rr/FloatWars/actions/workflows/deploy.yml/badge.svg)](https://github.com/sas13rr/FloatWars/actions/workflows/deploy.yml)

FloatWars to przeglądarkowa strategia terytorialna czasu rzeczywistego w 2.5D. Rozwijaj gospodarkę, zawieraj sojusze i prowadź walkę na lądzie, na morzu i w powietrzu.

Beta 1.0.1 odświeża Menu i HUD kolorowymi przyciskami 3D oraz animacjami okien, szuflady budowy i powiadomień.

Beta 1.0.2 poprawia wybór trasy i kliknięcia celu przy desancie morskim.

Beta 1.1 wzmacnia natarcie przy przewadze wojska, podkreśla obronną rolę wyżyn i gór oraz dodaje rozpoznawalne zabytki i cztery warianty zwykłych budynków.

Beta 1.1.1 losuje zestaw garnizonów z rzeczywistych punktów na mapie. Każde z 205 miast w katalogu ma własny zabytek 2.5D.

Beta 1.3 dodaje profil gracza ze zmianą nicku, flagi ze zdjęć i aktualizację flag na żywo w Lobby, HUD i na mapie.

Beta 1.4 dodaje nicki GośćXXX, wspólny modal profilu i konta, handel lotniczy oraz większy Świat (Wielki).

Beta 1.5 wstrzymuje handel między walczącymi krajami, ustawia dominację na 85% lądu, zachowuje pełne odliczanie w Multiplayerze i daje graczom 11% premii do regeneracji żołnierzy.

Beta 1.9 wprowadza pięciopoziomowe Drzewko Badań, skażenie po uderzeniu, desant powietrzny i naloty wsparcia. Nacje rozwijają arsenał i obronę SAM, a do Lobby można dołączyć przez link zaproszenia.

Beta 1.8.1 naprawia przedwczesne zakończenie Multiplayer, dodaje tryb obserwacji po porażce i dyplomację między graczami. Interfejs, rysowanie mapy i odświeżanie tras handlowych wykonują mniej pracy w późnej fazie meczu.

Beta 1.8 dodaje wspólne lądowanie oraz głosowania nad pauzą i prędkością w Multiplayer. Mapy są większe, stolice losowane z katalogów geograficznych, a front domyka małe otoczone enklawy.

**[▶️ Zagraj teraz](https://sas13rr.github.io/FloatWars/)**

## ⚔️ Co znajdziesz w grze

- **Solo i Multiplayer Online.** Dołącz do pokoju 8-literowym kodem. Supabase Realtime synchronizuje komendy, a deterministyczna symulacja korzysta z generatora `mulberry32`.
- **Zapisy lokalne i w chmurze.** Zapisuj mecze Solo i Lobby. W Lobby zapis wykonuje Host albo zatwierdzają go gracze w głosowaniu.
- **Ekonomia i mapa 2.5D.** Góry i pory roku wpływają na rozgrywkę. Przejmuj złoża i Kopalnie Węgla, rozwijaj Gospodarstwa i Fabryki oraz połącz je z siecią kolejową i handlem morskim przez Porty.
- **Wojsko, badania i dyplomacja.** Buduj Forty, Bazy wojskowe, Lotniska, Okręty i Radary. W późnej fazie gry odblokuj Silosy Rakietowe oraz obronę SAM. Rozwijaj Drzewko Badań i negocjuj z innymi państwami.
- **Flagi, dźwięk i telefon.** Projektuj flagę w SVG, korzystaj z efektów Web Audio API i graj na responsywnym interfejsie z gestami dotykowymi.

## 🎮 Sterowanie

| Akcja | Komputer | Telefon |
| --- | --- | --- |
| Zajmij teren lub zaatakuj | Kliknij cel lewym przyciskiem myszy | Dotknij celu |
| Otwórz Dyplomację | Kliknij państwo prawym przyciskiem myszy (PPM) | Przytrzymaj palec na państwie przez ok. 450 ms |
| Przesuń mapę | `WASD` lub strzałki | Przeciągnij jednym palcem |
| Przybliż lub oddal mapę | Kółko myszy albo `+` / `−` | Zsuń lub rozsuń dwa palce (pinch-to-zoom) |
| Zmień procent armii wysyłanej do ataku | `Shift` + kółko myszy | Użyj suwaka armii |
| Buduj i badaj | `1`–`5` wybierają miasto, fort, fabrykę, stolicę lub port. `T` otwiera badania | Użyj przycisków **Buduj** i **Badania** |
| Menu, pauza i kamera | `Esc` otwiera menu lub zamyka panel. `P` przełącza pauzę. `R` dopasowuje widok mapy | Użyj przycisków menu i pauzy na ekranie |

W meczu online pauzę i prędkość ustala Host.

## 🛠️ Uruchomienie lokalne

Użyj Node.js 24, tej samej wersji co w GitHub Actions. W katalogu repozytorium zainstaluj zależności i uruchom serwer deweloperski.

```bash
npm install
npm run dev
```

Serwer deweloperski udostępnia grę pod adresem [http://localhost:3000](http://localhost:3000).

Aby przygotować wersję produkcyjną, uruchom `npm run build`. Vite zapisze wynik w `dist/`.

### Konfiguracja Supabase

Skopiuj `.env.example` do `.env.local` i ustaw poniższe zmienne, aby włączyć konta, zapisy w chmurze i Multiplayer Online. [Plik przykładowy](.env.example)

| Zmienna | Wartość |
| --- | --- |
| `VITE_SUPABASE_URL` | URL projektu Supabase |
| `VITE_SUPABASE_ANON_KEY` | Publiczny klucz `anon` lub `publishable` z tego samego projektu |

**Bez tych wartości** gra działa lokalnie w jednej przeglądarce. Zapisy lokalne korzystają z `localStorage`.

**Nigdy nie używaj klucza `service_role` na froncie.** Vite osadza wartości zmiennych `VITE_*` w publicznej paczce JavaScript.

Jeśli konfigurujesz własny projekt, przygotuj tabele `fw_accounts`, `fw_saves` i `fw_lobbies` według SQL oraz migracji w repozytorium. Po restarcie Vite sprawdź połączenie w konsoli przeglądarki poleceniem `await window.__fwCloudTest()`. [Schemat i RPC](js/cloudConfig.js) · [Migracje](supabase/migrations)

## 🚀 Wdrożenie na GitHub Pages

Workflow uruchamia się po każdym pushu na `main`. Wykonuje `npm ci` i `npm run build`, przekazuje obie zmienne Supabase z sekretów repozytorium i publikuje `dist/`. [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)

W ustawieniach GitHub Pages jako źródło publikacji wybierz **GitHub Actions**. Aby wdrożona gra korzystała z Supabase, dodaj obie wartości jako sekrety repozytorium o nazwach z tabeli powyżej.
