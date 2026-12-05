# Nitpicker

[English version](README.md)

*Mówisz, machasz kursorem nad ekranem, a agent kodujący wreszcie rozumie, co znaczy „to tutaj”.*

**Status:** projekt prywatny używany przez autora. Traktuj go jako użyteczny, nie jako poddany audytowi.

## Co to jest

Masz stronę WWW, w której czterdzieści drobiazgów jest nie tak. Masz też agenta kodującego, który nie widzi Twojego kursora, nie słyszy westchnień i nie zgadnie, o który z dziewięciu identycznych przycisków Ci chodzi. Wskazywanie ekranu palcem i mówienie „to” świetnie działa na kolegę z zespołu, a zupełnie nie działa na model językowy. Nitpicker rozwiązuje ten problem za Ciebie — tak jak naprawiam większość rzeczy, które psują małpy.

Nagrywa sesję feedbacku w Chrome (kursor, kliknięcia, przewijanie, Twój głos, wpisane komentarze, znaczniki „dokładnie to”) i zamienia ją w bundle, który agent kodujący czyta jako tekst i pliki PNG. Konkretne elementy:

- rozszerzenie Chrome (`extension/`), ładowane jako rozpakowane (*Load unpacked*), które nagrywa sesję i pobiera jedno archiwum `.zip`;
- narzędzia na hoście, czysty Node: `bin/process` (transkrybuje, jeśli nagrano dźwięk, oraz zapisuje `transcript.md` i cropy), `bin/at` (stan sesji w dowolnej chwili), `bin/replay` (odtwarza stronę w Playwrighcie);
- zamiana mowy na tekst przez Whisper (`transcribe.py`, faster-whisper, model `large-v3-turbo`), w dowolnym języku obsługiwanym przez Whispera (pomijana całkowicie w sesjach z samymi komentarzami);
- skill dla agenta, `.claude/skills/nitpicker-bundle/SKILL.md`, który mówi agentowi kodującemu, jak czytać bundle i dzielić go na zgłoszenia.

```mermaid
flowchart LR
  ext[Rozszerzenie Chrome] -->|zatrzymanie nagrania| zip[bundle .zip w Pobranych]
  zip --> proc[bin/process + Whisper]
  proc --> bundle[bundle: transcript.md, cropy, JSONL]
  bundle --> at[bin/at]
  bundle --> replay[bin/replay]
  bundle --> skill[skill agenta nitpicker-bundle]
```

## Instalacja

Złożenie tego do kupy jest na tyle proste, że poradzi sobie nawet małpa. Potrzebujesz Node >= 22.2, Chrome 120 lub nowszego oraz Pythona 3.10 do 3.13 z `venv` do transkrypcji (przypięte wersje `numpy` i `onnxruntime` mają pakiety wheel tylko dla tych wersji). Napisane pod Linuksa — jedyny system, na którym było uruchamiane: `lib/transcribe.js` szuka Pythona z venva pod `bin/python`, więc Windows nie jest obsługiwany.

```
git clone https://github.com/analogies-io/nitpicker.git
cd nitpicker
python3 -m venv ~/.venvs/feedback-recorder          # lub dowolna ścieżka, wtedy export FEEDBACK_RECORDER_VENV=<path>
~/.venvs/feedback-recorder/bin/pip install -r requirements.txt
npm ci
npx playwright install chromium                      # dla bin/replay i testów przeglądarkowych
npm test
```

`bin/process` uruchamia `transcribe.py` Pythonem z venva i sam dodaje katalogi `nvidia/*/lib` z tego venva do `LD_LIBRARY_PATH`.

**GPU czy CPU.** Whisper działa na GPU NVIDIA (CUDA), jeśli jest dostępne, a w przeciwnym razie na CPU (`device="auto"`). Na CPU też działa, tylko znacznie wolniej; jak bardzo wolniej — tego nie mierzono. Wiersze `nvidia-*` w `requirements.txt` to biblioteki CUDA dla GPU; instalują się niezależnie od sprzętu.

## Pierwsze uruchomienie: język i model

Wytresowane naczelne mają w zwyczaju zapominać, że rozpoznawaniu mowy trzeba powiedzieć, jakiego języka słucha. Więc program pyta — raz. Gdy `bin/process` uruchomiony w terminalu po raz pierwszy musi coś transkrybować i nie ma zapisanego języka, pyta, w jakim języku mówisz (kod Whispera, np. `en`, `de`, `pl` albo `auto`, żeby Whisper wykrywał język osobno dla każdego nagrania), pobiera model, zapisuje odpowiedź, a potem robi transkrypcję.

- **Model.** `large-v3-turbo` ma około 1,6 GB (plik modelu liczy 1617884929 bajtów). Trafia do pamięci podręcznej Hugging Face, domyślnie `~/.cache/huggingface/hub` (`HF_HOME` pozwala zmienić lokalizację). `bin/process` pobiera go przy tej pierwszej konfiguracji, żeby długie pobieranie odbyło się od razu i na widoku; uruchomienie z zapisanym językiem, z `--language` albo bez terminala nigdy nie pobiera modelu na etapie konfiguracji (sama transkrypcja nadal pobiera model, jeśli go brakuje).
- **Język.** Zapisywany w `~/.config/nitpicker/config.json` (`$XDG_CONFIG_HOME/nitpicker/config.json`, jeśli ta zmienna jest ustawiona; `NITPICKER_CONFIG` wskazuje inny plik) jako `{ "language": "en" }`. Kod nieznany Whisperowi jest odrzucany zanim cokolwiek zostanie pobrane lub zapisane; następnym razem pytanie pojawi się ponownie.
- **Jedno uruchomienie w innym języku:** `bin/process <bundle> --language <code|auto>`. Niczego nie zapisuje.
- **Zmiana domyślnego języka:** edytuj plik konfiguracyjny albo usuń go, żeby przy kolejnym uruchomieniu w terminalu zostać zapytanym ponownie.
- **Bez terminala** (skrypt, agent): bez zapisanego języka i bez `--language` `bin/process` kończy działanie z kodem wyjścia 2 i o tym informuje; nigdy nie czeka na wejście. Podaj `--language <code|auto>` albo zapisz plik konfiguracyjny.

Bundle, który ma już `words.json`, nigdy nie jest transkrybowany ponownie i o nic nie pyta.

## Nagrywanie

Część, którą faktycznie zrobisz samodzielnie, więc streściłem ją krótko. Z grubsza.

1. Chrome, `chrome://extensions`, tryb programisty, „Load unpacked”, wskaż katalog `extension/`.
2. Otwórz stronę opcji rozszerzenia (prawy przycisk myszy na ikonie na pasku narzędzi, Opcje). Wybierz **Recording mode** (**Voice + typed comments** — domyślny, albo **Typed comments only — no microphone**), przyznaj dostęp do mikrofonu, jeśli głos jest włączony, i wybierz modyfikator dla znaczników i komentarzy.
3. Start i stop (na karcie, którą chcesz nagrywać; inne karty otwarte w tym momencie nigdy nie są nagrywane, natomiast karty otwarte z niej już tak): przycisk na pasku narzędzi albo `Ctrl+Shift+Y` (strona opcji pokazuje skrót; możesz go zmienić pod `chrome://extensions/shortcuts` — skrót ustawiony tam przetrwa przeładowanie, `suggested_key` działa tylko wtedy, gdy kombinacja jest wolna). Plakietka ikony pokazuje
   `REC` podczas nagrywania głosu i komentarzy, `TXT` podczas nagrywania samych komentarzy oraz `ERR`, gdy brakuje mikrofonu (w trybie głosowym) lub nie udało się pobrać archiwum zip;
   gdy brakuje konfiguracji, otwiera się strona opcji z banerem mówiącym, co zrobić (najedź na przycisk na pasku, żeby zobaczyć treść błędu). Próba startu na karcie niebędącej stroną WWW jest odrzucana.
4. Mów (gdy głos jest włączony), ruszaj kursorem, klikaj, przewijaj. Dwa gesty używają skonfigurowanego modyfikatora (domyślnie `Ctrl+Shift`) i nigdy nie docierają do samej strony (żadnej nawigacji, żadnej nowej karty, żadnego menu kontekstowego):
   - `<modifier> + lewy klik`: znacznik („dokładnie to”), widoczny w transkrypcie jako `★[mNNN ...]`.
   - `<modifier> + prawy klik`: otwiera kompaktowy edytor komentarzy w Shadow DOM przypięty do tego punktu i elementu (`Ctrl+Enter` / `Cmd+Enter` zapisuje, `Enter` wstawia nową linię, `Esc` anuluje; niepuste szkice zapisują się automatycznie przy zatrzymaniu lub nawigacji; ponowne wywołanie przy niepustym szkicu ostrzega bezpośrednio w oknie, a przy pustym przenosi go po cichu), widoczny jako `[cNNN ...]`.
5. Zmień modyfikator lub tryb nagrywania na stronie opcji (`Ctrl`, `Shift`, `Alt`, `Ctrl+Shift`, `Ctrl+Alt`); zmiana wchodzi w życie od kolejnej sesji.
6. Po zatrzymaniu rozszerzenie pobiera jeden plik `<YYYY-MM-DD-HHMMSS>-<slug>.zip` do folderu Pobrane (archiwum zip bez kompresji z jednym katalogiem `<YYYY-MM-DD-HHMMSS>-<slug>/` w środku) zawierający `session.json`, `audio.webm` (pomijany w trybie samych komentarzy, gdzie `session.json` ustawia `audio: null`),
   `samples.jsonl`, `events.jsonl`, `elements.jsonl`, `storage.jsonl`, `keyframes/NNNN.webp` (stratny WebP, jakość 0.9; bundle nagrane przed 2026-11-30 mają `.png`). Wszystko jest buforowane
   do momentu zatrzymania: awaria przeglądarki powoduje utratę sesji. Jeśli pobieranie się nie powiedzie albo je anulujesz, plakietka pokazuje `ERR`, a na stronie opcji dostępny jest przycisk „Save last recording again” (działa do kolejnego nagrania i tylko dopóki przeglądarka nie została zrestartowana ani rozszerzenie przeładowane). Dane są surowe; nic nie jest nigdzie wysyłane. Wpisywany tekst jest zapisywany z wyjątkiem pól haseł. Rozpakuj zip narzędziami na hoście (kolejne sekcje) do ignorowanego przez gita katalogu `.feedback/`.

## Udostępnianie rozszerzenia (dla testerów)
Dla małp, które nie są Tobą.

`npm run pack` zapisuje `dist/nitpicker-<version>.zip` (wersja pochodzi z `extension/manifest.json`): pliki uruchomieniowe rozszerzenia w jednym katalogu `nitpicker-<version>/`, bez testów.
Tester:
1. rozpakowuje `nitpicker-<version>.zip`;
2. Chrome, `chrome://extensions`, włącza tryb programisty, „Load unpacked”, wskazuje katalog `nitpicker-<version>/`;
3. na stronie opcji wybiera **Typed comments only — no microphone** (bez żadnej konfiguracji) albo **Voice + typed comments** i przyznaje dostęp do mikrofonu;
4. nagrywa ze strony przyciskiem na pasku lub skrótem `Ctrl+Shift+Y`; po zatrzymaniu plik `.zip` trafia do Pobranych;
5. odsyła ten zip. Archiwum zawiera zrzuty ekranu, wpisywany tekst, komentarze oraz (gdy głos jest włączony) nagranie głosu: wysyłaj je wyłącznie osobie, która o nie prosiła.

Zachowanie oczekiwane, to nie błędy: Chrome przy instalacji wymienia uprawnienie „Manage your downloads” („Zarządzaj pobranymi plikami”), a w niektórych kompilacjach przy starcie pokazuje komunikat o rozszerzeniach w trybie programisty. Aktualizacja zainstalowanej kopii do wersji z nowym uprawnieniem `downloads` sprawia, że Chrome wyłącza rozszerzenie do czasu zaakceptowania uprawnienia. Polityka korporacyjna wymuszająca pytanie, gdzie zapisać każdy plik, może nadpisać lokalizację Pobranych.

## Przetwarzanie
Miejsce, w którym oddaję żmudną robotę Whisperowi i kawałkowi Node'a, bo ktoś musi ją zrobić.

```
bin/process <bundle-dir | bundle.zip> [--min-dwell ms] [--min-prob p] [--language code|auto]
```
`bin/process`, `bin/at` i `bin/replay` przyjmują plik `.zip` z rozszerzenia (na przykład `~/Downloads/<bundle-id>.zip`) zamiast katalogu bundle'a: jest on rozpakowywany do `<repo>/.feedback/<bundle-id>/` (stderr: `unpacked to <dir>`), po czym narzędzie kontynuuje pracę na tym katalogu. Jeśli taki katalog już istnieje, narzędzie odmawia i podaje jego nazwę; przekaż wtedy katalog zamiast zipa. Katalogi bundle'a działają tak jak dotychczas.

Waliduje bundle, uruchamia `transcribe.py` tylko wtedy, gdy `session.audio !== null` i brakuje `words.json` (dzięki czemu bundle z samymi komentarzami oraz ponowne uruchomienia zmieniające próg nie potrzebują transkrypcji, Pythonowego venva, GPU ani języka),
zapisuje jeden plik `transcript.md` (układ dla samego głosu bez zmian, dla samych komentarzy bezpośrednio, a gdy występują oba typy — osobne sekcje `## Voice` i `## Comments`) oraz `crops/sNNN.png` (po jednym na segment mowy ze wskazaniem kursora), `crops/mNNN.png` (po jednym na znacznik) i `crops/cNNN.png` (po jednym na wpisany komentarz; cropy to zawsze PNG). Keyframe'y WebP są dekodowane w headless Chromium Playwrighta (`npx playwright install chromium`), uruchamianym tylko wtedy, gdy bundle zawiera keyframe'y WebP.
Domyślnie: `--min-dwell 400`, `--min-prob 0.5`. Brak argumentu wypisuje sposób użycia i kończy działanie kodem 2.

## Odpytanie jednego momentu
Bundle to długa sesja. Agent, który potrzebuje jednej sekundy z niej, może zapytać dokładnie o tę sekundę.

```
bin/at <bundle-dir | bundle.zip> <time> [--min-dwell ms]     # time: mm:ss.d, h:mm:ss.d lub sekundy
```
Wypisuje jedną linię JSON: URL, viewport, scroll, kursor, stos elementów i ich sąsiadów ze szczegółami ze słownika,
ślad zatrzymania kursora (od 3 s przed do 1 s po), tekst wpisany w tym samym oknie (`typed`), ostatni keyframe, crop (`crops/cNNN.png` > `crops/mNNN.png` > `crops/sNNN.png`), segment mowy oraz dowolny wpisany `comment` w tej dziesiątej części sekundy.

```
bin/at <bundle-dir | bundle.zip> --markers
bin/at <bundle-dir | bundle.zip> --comments
```
`--markers` wypisuje po jednej linii rozdzielanej tabulatorami na każdy znacznik (9 kolumn: id, czas, URL, id najbardziej wewnętrznego elementu, tag, tekst do 40 znaków,
ścieżka CSS, plik cropa, id segmentu). `--comments` wypisuje po jednej linii rozdzielanej tabulatorami na każdy wpisany komentarz (te same 9 kolumn plus treść komentarza zwinięta do jednej linii i przycięta do 80 znaków). Zapytanie o czas znacznika lub komentarza zwraca jego crop (`crops/mNNN.png` lub `crops/cNNN.png`).

## Odtwarzanie
Gdy obrazek nie wystarcza, możesz odbudować stronę i obejrzeć, jak błąd zdarza się ponownie.

```
bin/replay <bundle-dir | bundle.zip> <time>                       # to samo co --to <time>
bin/replay <bundle-dir> --from <time> --to <time> [--headed]
```
Chromium z Playwrighta z nagranym viewportem, proporcją pikseli urządzenia, schematem kolorów, preferencją `reduced motion`, ciasteczkami i
storage; odtwarza ruchy, kliknięcia, kółko myszy i klawisze sterujące po współrzędnych w nagranym tempie (zdarzenia sprzed `--from`
wykonują się bez czekania); znaczniki i wpisane komentarze nie są odtwarzane; wpisywanie tekstu nie jest odtwarzane (ostrzeżenie). Przy każdym kliknięciu porównuje tag, tekst,
rolę i `aria-label` pod tym punktem z nagraniem i ostrzega przy różnicy. Kończy zapisem `replay-<mm-ss.d>.png`
w bundle'u i wypisuje `{ screenshot, finalUrl, warnings }`. Ustaw `NITPICKER_NO_SANDBOX=1` tam, gdzie sandbox Chromium jest niedostępny (kontenery).

## Własny słownik

Whisper przekręca nazwy produktów i identyfikatory sekcji. `transcribe.py` podaje mu listę terminów jako prompt początkowy: czyta
`vocabulary.txt` obok siebie, a jeśli ten plik nie istnieje, sięga po dostarczony `vocabulary.example.txt`.
Żeby zrobić własny, skopiuj przykład i edytuj go; git ignoruje `vocabulary.txt`:

```
cp vocabulary.example.txt vocabulary.txt
```

Jeden termin w linii; puste linie oraz linie zaczynające się od `#` są pomijane. Najbardziej pomagają identyfikatory sekcji oraz słowa produktowe używane na Twoich
stronach.

## Prywatność i ograniczenia
Ja wiem wszystko, ale to narzędzie celowo nie wie. Przeczytaj to, zanim przekażesz komuś bundle.

Rozszerzenie niczego nigdzie nie wysyła (nie wykonuje żadnych żądań sieciowych); wszystko trafia do archiwum zip na Twoim dysku. Jedyne
pobierania to te, które sam uruchamiasz: model Whispera z Hugging Face (zob. „Pierwsze uruchomienie: język i model”), pakiety Pythona oraz
Chromium Playwrighta.

- Tylko główna ramka: `iframe` i Shadow DOM nie są przeszukiwane.
- Ciasteczka HttpOnly są dla rozszerzenia niewidoczne (zazwyczaj to te sesyjne); nazwy ciasteczek i kluczy storage pasujące do
  `session`, `token`, `auth`, `jwt`, `csrf`, `xsrf`, `secret`, `passw` lub token `sid` są pomijane, a wartości wyglądające jak tokeny są maskowane.
- Stan po stronie serwera (JSF ViewState, sesja serwerowa) nie jest przenoszony przez `bin/replay`.
- Wpisywany tekst jest zapisywany (zdarzenia `type`, pokazywane jako linie `[typed ...]`, `[checked ...]` dla pól typu checkbox i radio oraz w `bin/at`), z wyjątkiem pól podobnych do haseł (`type=password`, `autocomplete` `cc-*`, `one-time-code`, `current-password`, `new-password`, hasło przełączone przez stronę na typ tekstowy): tam odnotowywany jest wyłącznie fakt, że coś wpisano. Wpisane komentarze (`[cNNN ...]`) to jawne notatki stworzone przez użytkownika; nagłówek edytora nigdy nie odczytuje tekstu z pól wrażliwych, a sam edytor nigdy nie trafia do `elements.jsonl`, `samples.jsonl`, `events.jsonl` ani do cropów. Wartości pozostałych pól nie są odczytywane.
- Zrzuty keyframe'ów pokazują to, co było widać na ekranie: hasło odsłonięte przyciskiem „pokaż” albo widoczny numer karty mogą pojawić się w `keyframes/*` (i w cropach). Pliki tekstowe pozostają czyste; trzymaj bundle w ignorowanym przez gita katalogu `.feedback/`.
- Transkrypcja na CPU jest wolna; dokładność znaczników czasu słów nie była mierzona ze stoperem w ręku.
- Etykiety w transkrypcie (`kursor:` i podobne) to stały tekst i nie dostosowują się do języka mowy.

## Jak agent czyta bundle
Przeczytaj najpierw `transcript.md` w całości (w sesjach mieszanych rozdziela `## Voice` i `## Comments`; w sesjach z samymi komentarzami nagłówek zawiera `- Audio: none`): każda linia `[sNNN mm:ss.d · kursor: <hint>]` to segment mowy z miejscem, w którym
kursor zatrzymał się najdłużej (wskazówka, nie twarde przypisanie); `★[mNNN ...]` to znacznik, czyli developerskie „dokładnie to”; `[cNNN ...]` to wpisany komentarz przypięty do dokładnej pozycji wskaźnika i elementu w chwili kliknięcia (crop `crops/cNNN.png`); `[nav ...]`
to zmiana strony; `[typed ...]` to końcowy tekst wpisany do pola, z czasem jego ostatniej zmiany; ciąg kończy się na segmencie mowy, komentarzu, znaczniku, nawigacji lub pauzie powyżej 5 s (pole podobne do hasła mówi tylko, że coś wpisano); `[checked ...]` to stan pola checkbox lub radio, `on` lub `off`; `[?word]` to słowo o niskiej pewności rozpoznania. Otwórz `crops/cNNN.png`, `crops/mNNN.png` i `crops/sNNN.png`, żeby zobaczyć obraz wokół
kursora (czerwony krzyżyk). Uruchamiaj `bin/at <bundle> --markers` lub `bin/at <bundle> --comments` po zbiorcze tabele elementów oraz `bin/at <bundle> <mm:ss.d>` dla dowolnego momentu; po więcej szczegółów czytaj lub przeszukuj pliki JSONL przy użyciu `jq`
(`elements.jsonl` to słownik każdego identyfikatora elementu używanego w pozostałych plikach). `bin/replay <bundle> <time>` odbudowuje stronę.
Dłuższa wersja — w tym sposób grupowania sesji w zgłoszenia — znajduje się w skillu `.claude/skills/nitpicker-bundle/SKILL.md`.

## Hooki Git
Bo naczelne wciąż wklejają klucze API do śledzonych plików, a potem udają zaskoczone.

`.githooks/` odrzuca commit albo push, który dodaje hasło, klucz API lub token,
korzystając z [gitleaks](https://github.com/gitleaks/gitleaks) v8.30.1. Włącz je raz
na każdy klon:

```
git config core.hooksPath .githooks
```

- `pre-commit` skanuje zmiany w stagingu; `pre-push` skanuje każdy wypychany
  commit, włącznie z całą historią nowej gałęzi. Wykrycia podają plik
  i linię z zamaskowanym sekretem.
- Fail-closed (blokada przy braku narzędzia lub błędzie): bez `gitleaks` w `PATH` hooki odmawiają działania. Zainstaluj
  binarkę wydania v8.30.1 z
  <https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1>.
- Znany fałszywy alarm tłumi się komentarzem `gitleaks:allow` w tej samej linii.
- Testy: `npm test` lub `node --test test/gitleaks-hooks.test.mjs` (do przypadków
  skanujących wymagany jest `gitleaks` w `PATH`; bez niego te przypadki są pomijane,
  podczas gdy testy braku binarki, błędu narzędzia i sprawdzanie wersji nadal działają).

## Licencja

Apache License 2.0 (`Apache-2.0`), zobacz [LICENSE](LICENSE); nota o prawach autorskich znajduje się w [NOTICE](NOTICE). Rób z tym, co chcesz, w ramach
licencji — i nie wiń mnie, kiedy małpy zepsują coś jeszcze.
