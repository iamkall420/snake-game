# Snake Ultra — White Premium Edition

Play it live: **https://iamkall420.github.io/snake-game/**

A premium, dependency-free Snake game. Vanilla HTML + CSS + JavaScript —
no frameworks, no build step, no downloads. Open `index.html` and play.

## What makes it premium

- **Buttery 60 fps movement** — fixed-timestep grid logic with
  `requestAnimationFrame` rendering and smoothstep interpolation between
  ticks, so the snake glides instead of jumping cell to cell. Delta-time
  based, so speed is identical on 60 Hz and 120 Hz screens.
- **Retina-crisp canvas** — devicePixelRatio-aware rendering, capped
  particle pool, zero per-frame layout work. Stays smooth on phones.
- **3 game modes** — Classic (pure, no obstacles), Arcade (obstacles from
  level 2 + power-ups), Chill (relaxed pace). **Walls never kill — the
  snake passes straight through any edge and comes out the other side**,
  drawn on both sides while it crosses (a real portal, not a pop).
  Classic is the default mode; rocks in Arcade never spawn on the
  border cells, so a wrap can never land you on a rock.
- **Power-ups** — 🛡 Shield (survives one crash), 🐌 Slow-Mo, ⭐ 2× Points.
- **Golden apples** — rare, timed, worth +50. A countdown ring shows how
  long is left.
- **Big, juicy fruit** — apples (0.68 cell radius), golden apples
  (0.72) and power-up orbs (0.68) are huge and easy to spot on the board.
- **Combos** — eat quickly in a row for a ×2–×5 multiplier, with a
  draining combo bar.
- **Levels** — every 5 foods you level up: faster, more rocks, fanfare.
- **Leaderboard** — top 5 scores saved on your device, shown on the
  start and game-over screens, plus lifetime stats.
- **4 white themes** — Emerald, Ocean, Violet, Sunset. The snake, buttons
  and accents all follow your pick.
- **Synth sound** — all effects generated live with WebAudio (no audio
  files). Mute with `M` or the speaker button.
- **Mobile ready** — swipe controls (no buttons in the way), auto-pause
  when the tab is hidden. While a game is running the page never
  scrolls — swipes only steer the snake. Tap anywhere on the start
  screen to play, and anywhere on the game-over screen to play again.

## Files

```
index.html        markup — HUD, overlays, controls, D-pad
css/style.css     white premium theme (accent via CSS variables)
js/audio.js       WebAudio sound engine (window.SnakeAudio)
js/game.js        game engine — logic, rendering, input, UI wiring
```

## How to play

| Input | Action |
|---|---|
| ↑ ↓ ← → / WASD | Steer (turns are buffered, so fast inputs never get lost) |
| Space / P | Pause |
| Enter | Start / restart |
| M | Mute |
| Swipe | Mobile steering |

## Run locally

```bash
# any static server works, e.g.
python3 -m http.server 8000
# then open http://localhost:8000
```

Or just open `index.html` in a browser — everything is relative-path.

## Performance notes

- Logic ticks are fixed-interval; rendering interpolates with
  `smoothstep(t) = 3t² − 2t³` between the previous and current grid
  positions.
- Particles are pooled and capped (220 max); floating texts capped at 12.
- The snake body is drawn without per-segment shadow blur (only the head
  glows) — the single most expensive canvas operation, used once.
- `localStorage` keys: `snake-ultra-best`, `snake-ultra-board`,
  `snake-ultra-stats`, `snake-ultra-accent`, `snake-ultra-mode`,
  `snake-ultra-speed`, `snake-ultra-muted`.
