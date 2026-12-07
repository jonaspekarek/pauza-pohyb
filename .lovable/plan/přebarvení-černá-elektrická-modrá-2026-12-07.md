# Přebarvení: černá + elektrická modrá

Celá aplikace dostane novou barevnou paletu. Funkce, texty, rozložení a data zůstávají beze změny.

## Nový vzhled
- Pozadí: skoro černé (#0A0A0B), karty o stupeň světlejší grafitové (#17171A, zvýrazněné #1F1F23).
- Hlavní barva: elektrická modrá (#3B82F6) – tlačítka, aktivní záložka, průběhové kruhy, ikony.
- Doplňková barva: světle ledově modrá (#93C5FD) – informační prvky, simulace.
- Text: ledově bílý (#FAFAFA), vedlejší text neutrální šedá.
- Přechody a záře tlačítek v modrých tónech místo fialových; jemná modrá záře v horní části stránky.
- Varování (žlutá), chyba (korálová) a červený indikátor kamery zůstávají kvůli srozumitelnosti.
- Žádná zelená ani fialová.

## Kde se to projeví
Přehled, Limity, Cvičení, Nastavení, obrazovka pauzy „Čas vypršel“, kamera, úvodní průvodce, spodní navigace a barva lišty prohlížeče/instalované aplikace.

## Technické detaily
- `src/styles.css`: přepsat tokeny v `:root` (background, card, card-elevated, popover, primary, primary-glow, primary-deep, secondary, muted, accent, info, border, input, ring, chart-*, sidebar-*), gradienty `--gradient-primary/hero/page` a `--shadow-glow` na modré oklch hodnoty s nízkou chromou neutrálního pozadí (hue ~260, chroma ≤0.01).
- `src/components/pauza/CameraCoach.tsx`: natvrdo zadané fialové barvy kostry nahradit novými tokeny/modrou.
- `public/manifest.webmanifest` a theme-color v `src/routes/__root.tsx`: `#0A0A0B`.
- Ikony aplikací (app-*) neměnit.
- Ověření: kontrast textu ≥ 4.5:1, prohlídka všech karet na 360 px a desktopu, build bez chyb, stávající testy projdou.
