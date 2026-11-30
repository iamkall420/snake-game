/**
 * Snake Ultra — Game Engine
 * -------------------------
 * A premium single-page arcade game. Vanilla JS, zero dependencies.
 *
 * Architecture
 *   • Fixed-timestep logic (grid ticks) + requestAnimationFrame rendering.
 *   • Between two ticks every segment is interpolated with smoothstep
 *     easing, so the snake glides at a true 60 fps instead of jumping
 *     cell-to-cell (the trick the best web snake games use).
 *   • Delta-time accumulator keeps speed identical on 60 Hz and 120 Hz
 *     displays; rendering is devicePixelRatio-aware for crisp retina
 *     graphics. Particles are pooled and capped so the frame budget
 *     stays flat even on low-end phones.
 *
 * Modes: classic (pure, no obstacles) · arcade (obstacles +
 *        power-ups) · chill (relaxed pace). Walls never kill —
 *        the board is toroidal: the snake passes straight through
 *        any edge and comes out the other side, drawn on BOTH
 *        sides while it crosses (a real portal, not a pop).
 *        Rocks in Arcade mode never spawn on the border cells,
 *        so a wrap can never land the snake straight onto a rock.
 *
 * Files: index.html (markup) · css/style.css (white premium theme) ·
 *        js/audio.js (WebAudio synth) · js/game.js (this file).
 */
(function () {
  "use strict";

  /* ================================================================
     1. CONFIG — every tunable number lives here, no magic numbers
     ================================================================ */
  var COLS = 21;
  var ROWS = 21;
  var CELL = 30;                       // logical px per grid cell
  var BOARD_PX = COLS * CELL;          // 630

  var BASE_TICK = { slow: 165, normal: 130, fast: 95 }; // ms per grid step
  var MIN_TICK = 62;                   // fastest the game ever gets
  var SPEED_STEP = 4;                  // ms faster after every food eaten
  var CHILL_MULT = 1.18;               // chill mode is a touch slower

  var LEVEL_FOODS = 5;                 // foods per level
  var COMBO_WINDOW = 3500;             // ms to keep a combo alive
  var MAX_COMBO = 5;

  var POINTS = { apple: 10, golden: 50, powerup: 25 };
  var GOLDEN_EVERY = [12000, 20000];   // ms between golden apples
  var GOLDEN_LIFE = 7000;              // ms a golden apple stays
  var POWERUP_EVERY = [15000, 26000];  // ms between power-up orbs
  var POWERUP_TYPES = ["shield", "slow", "double"];
  var POWERUP_DUR = { slow: 6000, double: 10000 }; // ms (shield lasts until used)
  var MAX_OBSTACLES = 14;
  var OBSTACLES_PER_LEVEL = 2;

  var MAX_PARTICLES = 220;

  var ACCENTS = {
    emerald: { main: "#10b981", dark: "#059669", soft: "#d1fae5", ink: "#065f46" },
    ocean:   { main: "#0ea5e9", dark: "#0284c7", soft: "#e0f2fe", ink: "#075985" },
    violet:  { main: "#8b5cf6", dark: "#7c3aed", soft: "#ede9fe", ink: "#5b21b6" },
    sunset:  { main: "#f97316", dark: "#ea580c", soft: "#ffedd5", ink: "#9a3412" }
  };

  var POWERUP_META = {
    shield: { label: "Shield", icon: "🛡", color: "#8b5cf6" },
    slow:   { label: "Slow-Mo", icon: "🐌", color: "#0ea5e9" },
    double: { label: "2× Points", icon: "⭐", color: "#f59e0b" }
  };

  /* ================================================================
     2. STORAGE KEYS + DOM
     ================================================================ */
  var KEY = {
    best: "snake-ultra-best",
    board: "snake-ultra-board",
    stats: "snake-ultra-stats",
    accent: "snake-ultra-accent",
    mode: "snake-ultra-mode",
    speed: "snake-ultra-speed"
  };

  function $(id) { return document.getElementById(id); }

  var canvas = $("game");
  var ctx = canvas.getContext("2d");

  var el = {
    score: $("score"), level: $("level"), length: $("length"), best: $("best"),
    comboWrap: $("comboWrap"), comboFill: $("comboFill"), comboText: $("comboText"),
    chips: $("chips"),
    startOverlay: $("startOverlay"), pauseOverlay: $("pauseOverlay"), overOverlay: $("overOverlay"),
    startBtn: $("startBtn"), resumeBtn: $("resumeBtn"), quitBtn: $("quitBtn"),
    againBtn: $("againBtn"),
    finalScore: $("finalScore"), finalLevel: $("finalLevel"), newBest: $("newBest"),
    startStats: $("startStats"), startBoard: $("startBoard"), overBoard: $("overBoard"),
    pauseBtn: $("pauseBtn"), soundBtn: $("soundBtn")
  };

  /* ================================================================
     3. PERSISTED DATA (best score, top-5 board, lifetime stats)
     ================================================================ */
  function loadJSON(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  var best = loadJSON(KEY.best, 0) | 0;
  var board = loadJSON(KEY.board, []);          // [{score, level, date}]
  var stats = loadJSON(KEY.stats, { games: 0, eaten: 0, bestCombo: 0 });
  var accentName = loadJSON(KEY.accent, "emerald");
  var mode = loadJSON(KEY.mode, "classic");     // classic | arcade | chill
  var speedName = loadJSON(KEY.speed, "normal"); // slow | normal | fast
  if (!ACCENTS[accentName]) { accentName = "emerald"; }
  if (BASE_TICK[speedName] == null) { speedName = "normal"; }
  if (mode !== "classic" && mode !== "arcade" && mode !== "chill") { mode = "arcade"; }

  /* ================================================================
     4. STATE
     ================================================================ */
  var snake = [];        // [{x, y}] head first — current tick positions
  var prevSnake = [];    // positions before the last tick (for interpolation)
  var dir = { x: 1, y: 0 };
  var dirQueue = [];     // buffered turns (max 2) — inputs never get lost

  var food = null;       // {x, y} red apple
  var golden = null;     // {x, y, born, expires}
  var powerup = null;    // {x, y, type}
  var obstacles = [];    // [{x, y}] arcade rocks

  var score = 0;
  var foodsEaten = 0;
  var level = 1;
  var combo = 0;
  var lastEatAt = 0;

  var effects = { shield: false, slowUntil: 0, doubleUntil: 0, invulnUntil: 0 };

  var running = false;
  var paused = false;
  var tickMs = BASE_TICK.normal;
  var lastTickAt = 0;    // performance.now() of the last logic tick
  var acc = 0;           // ms accumulator for fixed-timestep logic
  var lastFrameAt = 0;

  var nextGoldenAt = 0;
  var nextPowerupAt = 0;
  var tongueUntil = 0;   // snake flicks its tongue every few seconds

  var shakeUntil = 0, shakeMag = 0;
  var flashUntil = 0;

  var particles = [];    // pooled burst particles
  var floaters = [];     // floating "+10" / "LEVEL UP!" texts

  var audio = window.SnakeAudio || { play: function () {}, setMuted: function () {}, isMuted: function () { return true; }, unlock: function () {} };

  /* ================================================================
     5. SMALL HELPERS (pure — unit-testable)
     ================================================================ */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function randInt(min, max) { return min + Math.floor(Math.random() * (max - min + 1)); }
  function cellKey(x, y) { return x + "," + y; }
  function wrapPos(v, max) { return (v + max) % max; } // toroidal wrap
  // Shortest signed step between two cells on a toroidal board,
  // so interpolation glides across the edge instead of snapping.
  function wrapDelta(a, b, max) {
    var d = b - a;
    if (d > max / 2) { d -= max; }
    else if (d < -max / 2) { d += max; }
    return d;
  }

  function isOccupied(x, y, ignoreTail) {
    var n = snake.length - (ignoreTail ? 1 : 0);
    for (var i = 0; i < n; i++) {
      if (snake[i].x === x && snake[i].y === y) { return true; }
    }
    for (var j = 0; j < obstacles.length; j++) {
      if (obstacles[j].x === x && obstacles[j].y === y) { return true; }
    }
    if (food && food.x === x && food.y === y) { return true; }
    if (golden && golden.x === x && golden.y === y) { return true; }
    if (powerup && powerup.x === x && powerup.y === y) { return true; }
    return false;
  }

  function randomEmptyCell() {
    for (var tries = 0; tries < 400; tries++) {
      var x = randInt(0, COLS - 1), y = randInt(0, ROWS - 1);
      if (!isOccupied(x, y, false)) { return { x: x, y: y }; }
    }
    return null; // board essentially full
  }

  function tickInterval() {
    var t = BASE_TICK[speedName] - foodsEaten * SPEED_STEP;
    if (mode === "chill") { t *= CHILL_MULT; }
    if (Date.now() < effects.slowUntil) { t *= 2; }
    return Math.max(t, MIN_TICK);
  }

  /* ================================================================
     6. PARTICLES + FLOATING TEXTS (pooled, capped, allocation-light)
     ================================================================ */
  function burst(x, y, color, count, power) {
    var n = Math.min(count, MAX_PARTICLES - particles.length);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var v = (0.6 + Math.random() * 1.8) * (power || 1);
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: 16 + Math.random() * 12, maxLife: 28,
        size: 1.6 + Math.random() * 2.6,
        color: color
      });
    }
  }

  function updateParticles() {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.x += p.vx; p.y += p.vy;
      p.vx *= 0.96; p.vy *= 0.96;
      p.life -= 1;
      if (p.life <= 0) { particles.splice(i, 1); }
    }
    for (var j = floaters.length - 1; j >= 0; j--) {
      var f = floaters[j];
      f.y -= 0.9; f.life -= 1;
      if (f.life <= 0) { floaters.splice(j, 1); }
    }
  }

  function addFloater(x, y, text, color) {
    floaters.push({ x: x, y: y, text: text, color: color || "#0f172a", life: 42 });
    if (floaters.length > 12) { floaters.shift(); }
  }

  /* ================================================================
     7. GAME SETUP — reset, spawning, levels
     ================================================================ */
  function reset() {
    var cy = Math.floor(ROWS / 2);
    snake = [{ x: 8, y: cy }, { x: 7, y: cy }, { x: 6, y: cy }];
    prevSnake = snake.map(function (s) { return { x: s.x, y: s.y }; });
    dir = { x: 1, y: 0 };
    dirQueue = [];
    obstacles = [];
    food = null;
    golden = null;
    powerup = null;
    particles = [];
    floaters = [];
    score = 0;
    foodsEaten = 0;
    level = 1;
    combo = 0;
    lastEatAt = 0;
    effects = { shield: false, slowUntil: 0, doubleUntil: 0, invulnUntil: 0 };
    running = false;
    paused = false;
    acc = 0;
    tickMs = tickInterval();
    var now = Date.now();
    nextGoldenAt = now + randInt(GOLDEN_EVERY[0], GOLDEN_EVERY[1]);
    nextPowerupAt = now + randInt(POWERUP_EVERY[0], POWERUP_EVERY[1]);
    placeFood();
    updateHud();
    el.pauseBtn.textContent = "⏸ Pause";
  }

  function placeFood() {
    var c = randomEmptyCell();
    if (c) { food = c; }
  }

  function spawnGolden() {
    var c = randomEmptyCell();
    if (!c) { return; }
    var now = Date.now();
    golden = { x: c.x, y: c.y, born: now, expires: now + GOLDEN_LIFE };
  }

  function spawnPowerup() {
    var c = randomEmptyCell();
    if (!c) { return; }
    powerup = { x: c.x, y: c.y, type: POWERUP_TYPES[randInt(0, POWERUP_TYPES.length - 1)] };
  }

  function randomInteriorCell() {
    // Rocks never spawn on the border ring — a wrap must never
    // land the snake straight onto a rock (that felt like a wall death).
    for (var tries = 0; tries < 400; tries++) {
      var x = randInt(1, COLS - 2), y = randInt(1, ROWS - 2);
      if (!isOccupied(x, y, false)) { return { x: x, y: y }; }
    }
    return null;
  }

  function addObstacles(count) {
    for (var i = 0; i < count && obstacles.length < MAX_OBSTACLES; i++) {
      var c = randomInteriorCell();
      if (c) { obstacles.push(c); }
    }
  }

  function levelUp() {
    level += 1;
    audio.play("levelup");
    var hx = snake[0].x * CELL + CELL / 2, hy = snake[0].y * CELL + CELL / 2;
    addFloater(hx, hy - 10, "LEVEL " + level + "!", "#0f172a");
    burst(hx, hy, "#f59e0b", 22, 1.4);
    if (mode === "arcade") { addObstacles(OBSTACLES_PER_LEVEL); }
  }

  /* ================================================================
     8. SCORING — combos, multipliers, leaderboard, stats
     ================================================================ */
  function awardPoints(base, px, py) {
    var now = Date.now();
    combo = (now - lastEatAt < COMBO_WINDOW) ? Math.min(combo + 1, MAX_COMBO) : 1;
    lastEatAt = now;
    var mult = combo * (now < effects.doubleUntil ? 2 : 1);
    var pts = base * mult;
    score += pts;
    stats.eaten += 1;
    if (combo > stats.bestCombo) { stats.bestCombo = combo; }
    saveJSON(KEY.stats, stats);
    if (score > best) {
      best = score;
      saveJSON(KEY.best, best);
    }
    var label = "+" + pts + (combo > 1 ? "  ×" + combo : "");
    addFloater(px, py, label, combo > 1 ? "#dc2626" : "#0f172a");
    return pts;
  }

  function recordScore() {
    board.push({ score: score, level: level, date: new Date().toISOString().slice(0, 10) });
    board.sort(function (a, b) { return b.score - a.score; });
    board = board.slice(0, 5);
    saveJSON(KEY.board, board);
  }

  /* ================================================================
     9. THE TICK — one grid step of game logic
     ================================================================ */
  function tick() {
    // Apply the oldest buffered turn (never reverse into ourselves).
    while (dirQueue.length) {
      var d = dirQueue.shift();
      if (d.x !== -dir.x || d.y !== -dir.y) { dir = d; break; }
    }

    var head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
    var now = Date.now();

    // Walls never kill — toroidal wrap (the standard formula):
    // the head reappears on the opposite edge, in every mode.
    head.x = wrapPos(head.x, COLS);
    head.y = wrapPos(head.y, ROWS);

    // What are we about to eat? (Tail cell frees up unless we grow.)
    var eatingApple = food && head.x === food.x && head.y === food.y;
    var eatingGolden = golden && head.x === golden.x && head.y === golden.y;
    var eatingPower = powerup && head.x === powerup.x && head.y === powerup.y;
    var growing = eatingApple || eatingGolden || eatingPower;

    var hitRock = obstacles.some(function (o) { return o.x === head.x && o.y === head.y; });
    var hitSelf = snake.some(function (s, i) {
      if (!growing && i === snake.length - 1) { return false; } // tail moves away
      return s.x === head.x && s.y === head.y;
    });

    if (hitRock || hitSelf) {
      if (effects.shield) {
        // Shield absorbs the crash once, then breaks.
        effects.shield = false;
        effects.invulnUntil = now + 1200;
        shake(6, 220);
        audio.play("shield");
        addFloater(snake[0].x * CELL + CELL / 2, snake[0].y * CELL - 6, "SHIELD SAVED YOU!", "#7c3aed");
        updateHud();
        return; // snake stays put this tick
      }
      if (now < effects.invulnUntil) { return; }
      return gameOver();
    }

    // Move: keep the previous positions for interpolation.
    prevSnake = snake.map(function (s) { return { x: s.x, y: s.y }; });
    snake.unshift(head);
    if (!growing) { snake.pop(); }

    var hx = head.x * CELL + CELL / 2, hy = head.y * CELL + CELL / 2;

    if (eatingApple) {
      foodsEaten += 1;
      awardPoints(POINTS.apple, hx, hy - 8);
      burst(hx, hy, "#fb7185", 14, 1);
      audio.play("eat");
      placeFood();
      var newLevel = Math.floor(foodsEaten / LEVEL_FOODS) + 1;
      if (newLevel > level) { levelUp(); }
    }
    if (eatingGolden) {
      foodsEaten += 1;
      awardPoints(POINTS.golden, hx, hy - 8);
      burst(hx, hy, "#fbbf24", 26, 1.6);
      audio.play("golden");
      golden = null;
      nextGoldenAt = now + randInt(GOLDEN_EVERY[0], GOLDEN_EVERY[1]);
    }
    if (eatingPower) {
      foodsEaten += 1;
      awardPoints(POINTS.powerup, hx, hy - 8);
      applyPowerup(powerup.type, hx, hy);
      powerup = null;
      nextPowerupAt = now + randInt(POWERUP_EVERY[0], POWERUP_EVERY[1]);
    }

    // Timed spawns + expiry.
    if (!golden && now >= nextGoldenAt) { spawnGolden(); }
    if (golden && now >= golden.expires) {
      golden = null;
      nextGoldenAt = now + randInt(GOLDEN_EVERY[0], GOLDEN_EVERY[1]);
    }
    if (!powerup && now >= nextPowerupAt) { spawnPowerup(); }

    // Occasional tongue flick for a little life.
    if (now > tongueUntil) { tongueUntil = now + randInt(2200, 4200); }

    tickMs = tickInterval();
    updateHud();
  }

  function applyPowerup(type, hx, hy) {
    var meta = POWERUP_META[type];
    var now = Date.now();
    if (type === "shield") {
      effects.shield = true;
      addFloater(hx, hy - 8, "SHIELD ON 🛡", meta.color);
    } else if (type === "slow") {
      effects.slowUntil = now + POWERUP_DUR.slow;
      addFloater(hx, hy - 8, "SLOW-MO 🐌", meta.color);
    } else if (type === "double") {
      effects.doubleUntil = now + POWERUP_DUR.double;
      addFloater(hx, hy - 8, "2× POINTS ⭐", meta.color);
    }
    burst(hx, hy, meta.color, 20, 1.3);
    audio.play("powerup");
  }

  function shake(mag, ms) {
    shakeMag = mag;
    shakeUntil = performance.now() + ms;
  }

  /* ================================================================
     10. GAME FLOW — start / pause / game over
     ================================================================ */
  function start() {
    audio.unlock();
    audio.play("start");
    document.body.classList.add("playing"); // locks page scroll while playing
    reset();
    hideOverlays();
    running = true;
    lastTickAt = performance.now();
    lastFrameAt = lastTickAt;
    acc = 0;
    stats.games += 1;
    saveJSON(KEY.stats, stats);
    updateHud();
  }

  function gameOver() {
    running = false;
    document.body.classList.remove("playing");
    flashUntil = performance.now() + 450;
    shake(9, 420);
    audio.play("death");
    burst(snake[0].x * CELL + CELL / 2, snake[0].y * CELL + CELL / 2, "#ef4444", 30, 1.8);
    var isNewBest = score > 0 && score >= best;
    recordScore();
    el.finalScore.textContent = "Score: " + score + "  ·  Length: " + snake.length;
    el.finalLevel.textContent = "Reached Level " + level + "  ·  Best combo ×" + Math.max(combo, 1);
    el.newBest.textContent = isNewBest ? "🎉 New best score!" : "";
    renderBoard(el.overBoard);
    el.overOverlay.classList.remove("hidden");
    el.pauseBtn.textContent = "⏸ Pause";
  }

  function togglePause() {
    if (!running) { return; }
    paused = !paused;
    el.pauseBtn.textContent = paused ? "▶ Resume" : "⏸ Pause";
    if (paused) {
      el.pauseOverlay.classList.remove("hidden");
    } else {
      el.pauseOverlay.classList.add("hidden");
      lastFrameAt = performance.now(); // avoid a huge dt jump on resume
    }
  }

  function quitToMenu() {
    running = false;
    paused = false;
    document.body.classList.remove("playing");
    reset();
    hideOverlays();
    el.startOverlay.classList.remove("hidden");
    renderStartScreen();
  }

  function hideOverlays() {
    el.startOverlay.classList.add("hidden");
    el.pauseOverlay.classList.add("hidden");
    el.overOverlay.classList.add("hidden");
  }

  /* ================================================================
     11. HUD + LEADERBOARD RENDERING (DOM — cheap, only on change)
     ================================================================ */
  function updateHud() {
    el.score.textContent = score;
    el.level.textContent = level;
    el.length.textContent = snake.length;
    el.best.textContent = best;

    // Combo bar (shows while a combo is alive).
    var now = Date.now();
    if (combo > 1 && now - lastEatAt < COMBO_WINDOW) {
      var frac = 1 - (now - lastEatAt) / COMBO_WINDOW;
      el.comboWrap.classList.remove("hidden");
      el.comboFill.style.width = Math.round(frac * 100) + "%";
      el.comboText.textContent = "COMBO ×" + combo;
    } else {
      el.comboWrap.classList.add("hidden");
      if (combo > 0 && now - lastEatAt >= COMBO_WINDOW) { combo = 0; }
    }

    // Active power-up chips.
    var chips = "";
    if (effects.shield) {
      chips += '<span class="chip shield">🛡 Shield</span>';
    }
    if (now < effects.slowUntil) {
      chips += '<span class="chip slow">🐌 Slow-Mo ' + Math.ceil((effects.slowUntil - now) / 1000) + 's</span>';
    }
    if (now < effects.doubleUntil) {
      chips += '<span class="chip double">⭐ 2× ' + Math.ceil((effects.doubleUntil - now) / 1000) + 's</span>';
    }
    el.chips.innerHTML = chips;
  }

  function renderBoard(container) {
    if (!board.length) {
      container.innerHTML = '<div class="board-empty">No scores yet — be the first!</div>';
      return;
    }
    var medals = ["🥇", "🥈", "🥉", "4.", "5."];
    var html = "";
    board.forEach(function (entry, i) {
      html += '<div class="board-row"><span>' + medals[i] + '</span>' +
        '<span class="board-score">' + entry.score + '</span>' +
        '<span class="board-meta">Level ' + entry.level + ' · ' + entry.date + '</span></div>';
    });
    container.innerHTML = html;
  }

  function renderStartScreen() {
    el.startStats.innerHTML =
      '<span><b>' + stats.games + '</b> games</span>' +
      '<span><b>' + stats.eaten + '</b> eaten</span>' +
      '<span><b>×' + Math.max(stats.bestCombo, 1) + '</b> best combo</span>' +
      '<span><b>' + best + '</b> best score</span>';
    renderBoard(el.startBoard);
  }

  /* ================================================================
     12. RENDERING — 60 fps, interpolated, retina-crisp
     ================================================================ */
  function setupCanvas() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = BOARD_PX * dpr;
    canvas.height = BOARD_PX * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function mixHex(a, b, t) {
    function ch(hex, i) { return parseInt(hex.substr(i, 2), 16); }
    var r = Math.round(lerp(ch(a, 1), ch(b, 1), t));
    var g = Math.round(lerp(ch(a, 3), ch(b, 3), t));
    var bl = Math.round(lerp(ch(a, 5), ch(b, 5), t));
    return "rgb(" + r + "," + g + "," + bl + ")";
  }

  // Draw a circle at (x, y) plus ghost copies shifted by one board
  // width/height, so a segment crossing an edge is visible on BOTH
  // sides at once — the portal effect. Off-board copies are clipped.
  function circleAt(x, y, r) {
    for (var ox = -1; ox <= 1; ox++) {
      for (var oy = -1; oy <= 1; oy++) {
        ctx.beginPath();
        ctx.arc(x + ox * BOARD_PX, y + oy * BOARD_PX, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function roundRectPath(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw(now) {
    var accent = ACCENTS[accentName];
    ctx.save();

    // Screen shake (death / shield save).
    if (now < shakeUntil) {
      var m = shakeMag * (1 - (shakeUntil - now) / 420);
      ctx.translate((Math.random() - 0.5) * m * 2, (Math.random() - 0.5) * m * 2);
    }

    // Board.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(-20, -20, BOARD_PX + 40, BOARD_PX + 40);
    ctx.strokeStyle = "rgba(15,23,42,0.055)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var g = 1; g < COLS; g++) {
      ctx.moveTo(g * CELL, 0); ctx.lineTo(g * CELL, BOARD_PX);
      ctx.moveTo(0, g * CELL); ctx.lineTo(BOARD_PX, g * CELL);
    }
    ctx.stroke();

    // Obstacles — smooth grey rocks.
    obstacles.forEach(function (o) {
      var ox = o.x * CELL, oy = o.y * CELL;
      ctx.fillStyle = "#cbd5e1";
      roundRectPath(ox + 3, oy + 3, CELL - 6, CELL - 6, 8);
      ctx.fill();
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.beginPath();
      ctx.arc(ox + CELL * 0.36, oy + CELL * 0.34, 3, 0, Math.PI * 2);
      ctx.fill();
    });

    // Apple — glowing red with a leaf.
    if (food) {
      var fx = food.x * CELL + CELL / 2, fy = food.y * CELL + CELL / 2;
      var pulse = 1 + Math.sin(now / 240) * 0.1;
      var fr = CELL * 0.68 * pulse;
      var glow = ctx.createRadialGradient(fx, fy, 1, fx, fy, fr * 2.6);
      glow.addColorStop(0, "rgba(239,68,68,0.35)");
      glow.addColorStop(1, "rgba(239,68,68,0)");
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(fx, fy, fr * 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ef4444";
      ctx.beginPath(); ctx.arc(fx, fy, fr, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#10b981";
      ctx.beginPath();
      ctx.ellipse(fx + fr * 0.45, fy - fr * 0.85, 7, 4, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      ctx.beginPath(); ctx.arc(fx - fr * 0.32, fy - fr * 0.32, fr * 0.26, 0, Math.PI * 2); ctx.fill();
    }

    // Golden apple — pulsing ring + countdown arc.
    if (golden) {
      var gx = golden.x * CELL + CELL / 2, gy = golden.y * CELL + CELL / 2;
      var remain = clamp((golden.expires - Date.now()) / GOLDEN_LIFE, 0, 1);
      var gp = 1 + Math.sin(now / 160) * 0.14;
      var gr = CELL * 0.72 * gp;
      var gglow = ctx.createRadialGradient(gx, gy, 1, gx, gy, gr * 2.8);
      gglow.addColorStop(0, "rgba(251,191,36,0.5)");
      gglow.addColorStop(1, "rgba(251,191,36,0)");
      ctx.fillStyle = gglow;
      ctx.beginPath(); ctx.arc(gx, gy, gr * 2.8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath(); ctx.arc(gx, gy, gr, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fff7d6";
      ctx.font = "bold 20px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("★", gx, gy + 0.5);
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(gx, gy, gr + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remain);
      ctx.stroke();
    }

    // Power-up orb — coloured with a white symbol.
    if (powerup) {
      var meta = POWERUP_META[powerup.type];
      var px = powerup.x * CELL + CELL / 2, py = powerup.y * CELL + CELL / 2;
      var pp = 1 + Math.sin(now / 200) * 0.12;
      ctx.fillStyle = meta.color;
      ctx.beginPath(); ctx.arc(px, py, CELL * 0.68 * pp, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "24px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(meta.icon, px, py + 0.5);
    }

    // Snake — interpolated positions, smoothstep eased.
    var t = running ? smoothstep((now - lastTickAt) / Math.max(tickMs, 1)) : 1;
    var n = snake.length;
    for (var i = n - 1; i >= 0; i--) {
      var prev = prevSnake[Math.min(i, prevSnake.length - 1)] || snake[i];
      var curr = snake[i];
      // Wrap-aware interpolation: glides across the edge instead of
      // snapping, and circleAt() shows the segment on both sides.
      var ix = prev.x + wrapDelta(prev.x, curr.x, COLS) * t;
      var iy = prev.y + wrapDelta(prev.y, curr.y, ROWS) * t;
      var cx = (ix + 0.5) * CELL, cy = (iy + 0.5) * CELL;
      var tailT = n <= 1 ? 0 : i / (n - 1); // 0 head → 1 tail
      var radius = CELL * (0.46 - tailT * 0.15);
      ctx.fillStyle = mixHex(accent.main, "#ffffff", tailT * 0.45);
      circleAt(cx, cy, radius);
    }

    // Head — glow, eyes, tongue flick.
    if (n > 0) {
      var hPrev = prevSnake[0] || snake[0];
      var hCurr = snake[0];
      var hx2 = hPrev.x + wrapDelta(hPrev.x, hCurr.x, COLS) * t;
      var hy2 = hPrev.y + wrapDelta(hPrev.y, hCurr.y, ROWS) * t;
      var hpx = (hx2 + 0.5) * CELL, hpy = (hy2 + 0.5) * CELL;
      // Eyes/tongue sit on the wrapped (visible) copy of the head.
      var hpxW = wrapPos(hpx, BOARD_PX), hpyW = wrapPos(hpy, BOARD_PX);
      ctx.save();
      ctx.shadowColor = accent.main;
      ctx.shadowBlur = 16;
      ctx.fillStyle = accent.dark;
      circleAt(hpx, hpy, CELL * 0.48);
      ctx.restore();

      var ex = dir.x * 6, ey = dir.y * 6;
      var perpX = -dir.y * 6.5, perpY = dir.x * 6.5;
      ctx.fillStyle = "#0f172a";
      ctx.beginPath(); ctx.arc(hpxW + ex + perpX, hpyW + ey + perpY, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(hpxW + ex - perpX, hpyW + ey - perpY, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(hpxW + ex + perpX + 1.2, hpyW + ey + perpY - 1.2, 1.3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(hpxW + ex - perpX + 1.2, hpyW + ey - perpY - 1.2, 1.3, 0, Math.PI * 2); ctx.fill();

      if (now < tongueUntil + 180 && now >= tongueUntil - 180) {
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 2;
        ctx.beginPath();
        var tx = hpxW + dir.x * (CELL * 0.48), ty = hpyW + dir.y * (CELL * 0.48);
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx + dir.x * 9 + perpX * 0.4, ty + dir.y * 9 + perpY * 0.4);
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx + dir.x * 9 - perpX * 0.4, ty + dir.y * 9 - perpY * 0.4);
        ctx.stroke();
      }
    }

    // Particles.
    particles.forEach(function (p) {
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;

    // Floating texts.
    floaters.forEach(function (f) {
      ctx.globalAlpha = clamp(f.life / 42, 0, 1);
      ctx.fillStyle = f.color;
      ctx.font = "800 15px -apple-system, 'Segoe UI', Roboto, sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(f.text, f.x, f.y);
    });
    ctx.globalAlpha = 1;

    // Death flash.
    if (now < flashUntil) {
      ctx.fillStyle = "rgba(239,68,68," + ((flashUntil - now) / 450 * 0.28).toFixed(3) + ")";
      ctx.fillRect(0, 0, BOARD_PX, BOARD_PX);
    }

    ctx.restore();
  }

  /* ================================================================
     13. MAIN LOOP — fixed-timestep logic, rAF rendering
     ================================================================ */
  function loop(now) {
    requestAnimationFrame(loop);
    var dt = now - lastFrameAt;
    lastFrameAt = now;
    if (dt > 100) { dt = 100; } // tab was hidden — don't spiral

    if (running && !paused) {
      acc += dt;
      tickMs = tickInterval();
      var steps = 0;
      while (acc >= tickMs && steps < 4) {
        lastTickAt = now;
        tick();
        acc -= tickMs;
        steps++;
        if (!running) { break; } // died mid-frame
      }
      if (steps === 4) { acc = 0; } // dropped frames — resync, never spiral
      if (combo > 1) { updateHud(); } // keep the combo bar draining smoothly
    }

    updateParticles();
    draw(now);
  }

  /* ================================================================
     14. INPUT — keyboard, swipe, D-pad
     ================================================================ */
  function setDir(x, y) {
    if (!running || paused) { return; }
    var last = dirQueue.length ? dirQueue[dirQueue.length - 1] : dir;
    if (x === -last.x && y === -last.y) { return; } // no reversing
    if (x === last.x && y === last.y) { return; }
    if (dirQueue.length < 2) { dirQueue.push({ x: x, y: y }); }
  }

  var KEYS = {
    ArrowUp: [0, -1], KeyW: [0, -1],
    ArrowDown: [0, 1], KeyS: [0, 1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0],
    ArrowRight: [1, 0], KeyD: [1, 0]
  };

  document.addEventListener("keydown", function (e) {
    if (KEYS[e.code]) {
      e.preventDefault();
      setDir(KEYS[e.code][0], KEYS[e.code][1]);
    } else if (e.code === "Space" || e.code === "KeyP") {
      e.preventDefault();
      if (running) { togglePause(); }
    } else if (e.code === "Enter") {
      if (!running) { start(); }
    } else if (e.code === "KeyM") {
      toggleSound();
    }
  });

  var touchX = 0, touchY = 0;
  canvas.addEventListener("touchstart", function (e) {
    e.preventDefault(); // stop pull-to-refresh / scroll from starting here
    touchX = e.touches[0].clientX;
    touchY = e.touches[0].clientY;
  }, { passive: false });
  // Block scrolling for any touch that moves over the board (incl. its padding).
  canvas.parentElement.addEventListener("touchmove", function (e) {
    e.preventDefault();
  }, { passive: false });
  canvas.addEventListener("touchend", function (e) {
    e.preventDefault();
    var dx = e.changedTouches[0].clientX - touchX;
    var dy = e.changedTouches[0].clientY - touchY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) { return; }
    if (Math.abs(dx) > Math.abs(dy)) { setDir(dx > 0 ? 1 : -1, 0); }
    else { setDir(0, dy > 0 ? 1 : -1); }
  }, { passive: false });

  // Auto-pause when the tab is hidden — no cheap deaths.
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && running && !paused) { togglePause(); }
  });

  /* ================================================================
     15. UI WIRING — buttons, modes, speeds, accents, sound
     ================================================================ */
  function markActive(selector, attr, value) {
    document.querySelectorAll(selector).forEach(function (b) {
      b.classList.toggle("active", b.getAttribute(attr) === value);
    });
  }

  function applyAccent(name) {
    accentName = name;
    var a = ACCENTS[name];
    var root = document.documentElement.style;
    root.setProperty("--accent", a.main);
    root.setProperty("--accent-dark", a.dark);
    root.setProperty("--accent-soft", a.soft);
    root.setProperty("--accent-ink", a.ink);
    markActive(".accent-dot", "data-accent", name);
    saveJSON(KEY.accent, name);
  }

  function toggleSound() {
    var m = !audio.isMuted();
    audio.setMuted(m);
    el.soundBtn.textContent = m ? "🔇" : "🔊";
  }

  el.startBtn.addEventListener("click", start);
  el.againBtn.addEventListener("click", start);
  // Tap anywhere on the start screen to play (button taps are handled above).
  el.startOverlay.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest("button")) { return; }
    if (!running) { start(); }
  });
  // Tap anywhere on the game-over screen to play again.
  el.overOverlay.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest("button")) { return; }
    if (!running) { start(); }
  });
  el.resumeBtn.addEventListener("click", togglePause);
  el.quitBtn.addEventListener("click", quitToMenu);
  el.pauseBtn.addEventListener("click", togglePause);
  el.soundBtn.addEventListener("click", function () {
    audio.unlock();
    toggleSound();
  });

  document.querySelectorAll("[data-mode]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      mode = btn.getAttribute("data-mode");
      saveJSON(KEY.mode, mode);
      markActive("[data-mode]", "data-mode", mode);
      audio.play("click");
      if (running) { start(); } // fresh run in the new mode
    });
  });

  document.querySelectorAll("[data-speed]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      speedName = btn.getAttribute("data-speed");
      saveJSON(KEY.speed, speedName);
      markActive("[data-speed]", "data-speed", speedName);
      audio.play("click");
      if (running) { start(); }
    });
  });

  document.querySelectorAll(".accent-dot").forEach(function (dot) {
    dot.addEventListener("click", function () {
      applyAccent(dot.getAttribute("data-accent"));
      audio.play("click");
    });
  });

  /* ================================================================
     16. BOOT + DEBUG HOOK (used by the headless smoke test)
     ================================================================ */
  setupCanvas();
  applyAccent(accentName);
  markActive("[data-mode]", "data-mode", mode);
  markActive("[data-speed]", "data-speed", speedName);
  el.soundBtn.textContent = audio.isMuted() ? "🔇" : "🔊";
  reset();
  renderStartScreen();
  requestAnimationFrame(loop);

  window.SnakeGame = {
    version: "2.3.0",
    start: start,
    step: tick,
    setDir: setDir,
    getState: function () {
      return {
        running: running, paused: paused,
        score: score, level: level, length: snake.length,
        best: best, combo: combo, mode: mode,
        snake: snake.map(function (s) { return { x: s.x, y: s.y }; }),
        food: food ? { x: food.x, y: food.y } : null,
        golden: !!golden, powerup: !!powerup,
        obstacles: obstacles.length,
        obstacleCells: obstacles.map(function (o) { return { x: o.x, y: o.y }; })
      };
    },
    setFoodAt: function (x, y) { food = { x: x, y: y }; return true; },
    spawnRocks: function (n) { addObstacles(n); return obstacles.map(function (o) { return { x: o.x, y: o.y }; }); }
  };
})();
