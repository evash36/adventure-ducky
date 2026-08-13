(() => {
  "use strict";

  // ---------- Canvas setup ----------
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  canvas.tabIndex = 0;
  const W = canvas.width;   // 800
  const H = canvas.height;  // 400
  const GROUND_H = 64;
  const GROUND_Y = H - GROUND_H;

  // ---------- DOM refs ----------
  const el = {
    overlay: document.getElementById("overlay"),
    pauseOverlay: document.getElementById("pause-overlay"),
    levelCompleteOverlay: document.getElementById("level-complete-overlay"),
    gameoverOverlay: document.getElementById("gameover-overlay"),
    winOverlay: document.getElementById("win-overlay"),
    startBtn: document.getElementById("start-btn"),
    resumeBtn: document.getElementById("resume-btn"),
    nextLevelBtn: document.getElementById("next-level-btn"),
    restartBtn: document.getElementById("restart-btn"),
    winRestartBtn: document.getElementById("win-restart-btn"),
    scoreLabel: document.getElementById("score-label"),
    gemLabel: document.getElementById("gem-label"),
    levelLabel: document.getElementById("level-label"),
    bestScore: document.getElementById("best-score"),
    levelCompleteTitle: document.getElementById("level-complete-title"),
    levelCompleteScore: document.getElementById("level-complete-score"),
    gameoverTitle: document.getElementById("gameover-title"),
    gameoverScore: document.getElementById("gameover-score"),
    gameoverBest: document.getElementById("gameover-best"),
    winScore: document.getElementById("win-score"),
    livesWrap: document.getElementById("lives"),
    livesCount: document.getElementById("lives-count"),
    btnJump: document.getElementById("btn-jump"),
    btnDuck: document.getElementById("btn-duck"),
  };

  const BEST_KEY = "obstacleDuckyBestScore";
  let bestScore = parseInt(localStorage.getItem(BEST_KEY) || "0", 10);
  el.bestScore.textContent = bestScore;

  // ---------- Audio (simple WebAudio beeps, no assets) ----------
  let actx = null;
  function ensureAudio() {
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { actx = null; }
    }
  }
  function beep(freq, dur, type, vol, delay) {
    if (!actx) return;
    try {
      const osc = actx.createOscillator();
      const gain = actx.createGain();
      osc.type = type || "square";
      osc.frequency.value = freq;
      gain.gain.value = vol || 0.08;
      osc.connect(gain);
      gain.connect(actx.destination);
      const now = actx.currentTime + (delay || 0);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.start(now);
      osc.stop(now + dur);
    } catch (e) { /* ignore */ }
  }
  const sfx = {
    jump: () => beep(520, 0.15, "square", 0.09),
    hit: () => beep(120, 0.3, "sawtooth", 0.12),
    point: () => beep(760, 0.08, "sine", 0.05),
    coin: () => { beep(880, 0.09, "square", 0.07); beep(1320, 0.12, "square", 0.06, 0.06); },
    warp: () => { beep(220, 0.1, "sine", 0.08); beep(440, 0.1, "sine", 0.08, 0.08); beep(660, 0.14, "sine", 0.08, 0.16); },
    levelup: () => { beep(523, 0.12, "square", 0.09); setTimeout(() => beep(659, 0.12, "square", 0.09), 110); setTimeout(() => beep(784, 0.18, "square", 0.09), 220); setTimeout(() => beep(988, 0.22, "square", 0.09), 330); },
    splash: () => { beep(420, 0.08, "sine", 0.09); beep(240, 0.18, "sine", 0.08, 0.05); beep(150, 0.22, "triangle", 0.07, 0.12); },
    gameover: () => { beep(300, 0.2, "sawtooth", 0.1); setTimeout(() => beep(180, 0.35, "sawtooth", 0.1), 180); },
  };

  // ---------- Level config ----------
  // Each level runs for LEVEL_SECONDS of play. Progress is measured in distance
  // (distance += speed * dt), so the finish line is speed * LEVEL_SECONDS.
  const LEVEL_SECONDS = 60;

  // Seconds into a level before the warp pipe appears. Kept early so it is
  // actually reachable — at 40% of a 60s level it sat 24s in, which most runs
  // never survived to see.
  const PIPE_AT_SECONDS = 7;

  const LEVELS = [
    { name: "Pond Park",     speed: 250, spawnMin: 0.9, spawnMax: 1.6, types: ["rock", "goomba"] },
    { name: "Windy Marsh",   speed: 320, spawnMin: 0.75, spawnMax: 1.35, types: ["rock", "bird", "goomba"] },
    { name: "Rocky Rapids",  speed: 390, spawnMin: 0.6, spawnMax: 1.15, types: ["rock", "bird", "tallrock", "goomba"] },
  ];

  LEVELS.forEach(l => {
    l.goal = l.speed * LEVEL_SECONDS;
    l.pipeAt = l.speed * PIPE_AT_SECONDS;
  });

  const LEVEL_STAR_BONUS = 100;
  const WIN_STAR_BONUS = 150;
  // Infinite lives: hits still cost you the stumble, feathers and brief
  // invulnerability, but a run never ends. Flip to false to restore the
  // STARTING_LIVES countdown and the Game Over screen.
  const INFINITE_LIVES = true;
  const STARTING_LIVES = 20;

  // ---------- Game state ----------
  let state = "start"; // start | playing | bonus | paused | levelComplete | gameover | win
  let prevStateBeforePause = "playing";
  let levelIndex = 0;
  let distance = 0;
  let score = 0;
  let lives = STARTING_LIVES;
  let obstaclesPassed = 0;
  let gemsCollected = 0;
  let pipeSpawnedForLevel = false;
  let activePipe = null;
  let toast = null; // { text, life }
  let animTime = 0;

  const player = {
    x: 90,
    y: GROUND_Y,
    w: 42,
    h: 44,
    vy: 0,
    ducking: false,
    grounded: true,
    invuln: 0,
    runCycle: 0,
    squash: 0,
    coyote: 0, // brief window after leaving a ledge where jumping still works
  };

  const GRAVITY = 2000;
  const JUMP_VELOCITY = -680;
  const DUCK_H = 26;
  const PIPE_TRIGGER_PAD = 55;

  // The duck never moves forward — the world scrolls under it. So clearing a
  // gap means staying airborne for the whole time it passes beneath the feet:
  //   (gapWidth + footSpan) / speed  must fit inside AIRTIME.
  // Gap width is therefore derived from each level's own speed, and kept well
  // under the theoretical maximum so the timing window stays generous.
  const AIRTIME = (2 * Math.abs(JUMP_VELOCITY)) / GRAVITY; // 0.68s
  const GAP_EASIEST = 0.3;  // fraction of the clearable maximum
  const GAP_HARDEST = 0.55;
  const COYOTE_TIME = 0.12; // grace period to still jump after leaving a ledge
  const WATER_SURFACE = GROUND_Y + 26;
  const PIT_BOTTOM = GROUND_Y + GROUND_H + 12; // dry pits kill once fully off-screen

  let obstacles = [];
  let gems = [];
  let pipes = [];
  let gaps = [];
  let particles = []; // dust / feather / sparkle / star / splash puffs
  let spawnTimer = 0;
  let gemSpawnTimer = 0;
  let gapSpawnTimer = 0;

  let bonus = null; // { progress, goal, speed, gems: [] }

  // parallax layers
  const clouds = [];
  for (let i = 0; i < 6; i++) {
    clouds.push({ x: Math.random() * W, y: 20 + Math.random() * 90, s: 0.6 + Math.random() * 0.8, speed: 12 + Math.random() * 10 });
  }
  const hills = [];
  for (let i = 0; i < 5; i++) {
    hills.push({ x: i * 260, w: 220 + Math.random() * 80, h: 50 + Math.random() * 40 });
  }
  let groundScrollX = 0;

  // ---------- Helpers ----------
  function rand(min, max) { return min + Math.random() * (max - min); }
  function choice(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function currentLevel() { return LEVELS[levelIndex]; }

  function resetPlayer() {
    player.y = GROUND_Y;
    player.vy = 0;
    player.ducking = false;
    player.grounded = true;
    player.invuln = 0;
    player.squash = 0;
    player.coyote = 0;
  }

  function resetGameFull() {
    levelIndex = 0;
    score = 0;
    lives = STARTING_LIVES;
    distance = 0;
    obstaclesPassed = 0;
    gemsCollected = 0;
    obstacles = [];
    gems = [];
    pipes = [];
    gaps = [];
    particles = [];
    spawnTimer = 1;
    gemSpawnTimer = 1.5;
    gapSpawnTimer = 4;
    pipeSpawnedForLevel = false;
    activePipe = null;
    bonus = null;
    toast = null;
    resetPlayer();
    updateHUD();
  }

  function resetLevelRuntime() {
    distance = 0;
    obstacles = [];
    gems = [];
    pipes = [];
    gaps = [];
    particles = [];
    spawnTimer = 1;
    gemSpawnTimer = 1.5;
    gapSpawnTimer = 4;
    pipeSpawnedForLevel = false;
    activePipe = null;
    bonus = null;
    resetPlayer();
  }

  function updateHUD() {
    el.scoreLabel.textContent = "Score: " + score;
    el.gemLabel.textContent = "💎 " + gemsCollected;
    el.levelLabel.textContent = "Level " + (levelIndex + 1) + ": " + currentLevel().name;
    // A counter rather than one glyph per life, so any number fits the HUD.
    el.livesCount.textContent = INFINITE_LIVES ? "∞" : Math.max(0, lives);
    el.livesWrap.classList.toggle("low", !INFINITE_LIVES && lives <= 3);
  }

  function showOverlay(node) {
    [el.overlay, el.pauseOverlay, el.levelCompleteOverlay, el.gameoverOverlay, el.winOverlay].forEach(o => o.classList.add("hidden"));
    if (node) node.classList.remove("hidden");
  }

  function showToast(text, life) {
    toast = { text, life: life || 2 };
  }

  // ---------- Gap helpers ----------
  // Everything scrolls at the same speed, so overlap checked at spawn time
  // stays true for the object's whole life.
  function gapOverlaps(x, w, pad) {
    pad = pad || 0;
    return gaps.some(g => x - pad < g.x + g.w && x + w + pad > g.x);
  }

  function pipeOverlaps(x, w, pad) {
    pad = pad || 0;
    return pipes.some(p => x - pad < p.x + p.w && x + w + pad > p.x);
  }

  // The gap the duck's feet are currently over, if any.
  function gapUnderFeet() {
    const footL = player.x + 10;
    const footR = player.x + player.w - 10;
    return gaps.find(g => footR > g.x && footL < g.x + g.w) || null;
  }

  function spawnGap() {
    // Widest gap the duck could clear with frame-perfect timing, for this level.
    const footSpan = player.w - 20;
    const maxClearable = currentLevel().speed * AIRTIME - footSpan;
    const w = rand(maxClearable * GAP_EASIEST, maxClearable * GAP_HARDEST);
    const x = W + 40;
    // Never carve the ground out from under a pipe, or merge with another gap.
    if (pipeOverlaps(x, w, 90) || gapOverlaps(x, w, 140)) return false;
    gaps.push({ x, w, water: Math.random() < 0.55, wave: Math.random() * 10 });
    return true;
  }

  // ---------- Obstacle / gem / pipe factories ----------
  function spawnObstacle() {
    const lvl = currentLevel();
    const type = choice(lvl.types);
    // Ground-based obstacles would float over a gap; birds are fine.
    const groundTypes = ["rock", "tallrock", "goomba"];
    if (groundTypes.includes(type) && gapOverlaps(W + 20, 40, 30)) return;
    let ob;
    if (type === "rock") {
      const h = rand(28, 42);
      ob = { type, x: W + 20, y: GROUND_Y - h, w: rand(24, 34), h, passed: false };
    } else if (type === "tallrock") {
      const h = rand(50, 64);
      ob = { type, x: W + 20, y: GROUND_Y - h, w: rand(26, 34), h, passed: false };
    } else if (type === "bird") {
      const h = 26;
      const flyY = GROUND_Y - player.h + 6;
      ob = { type, x: W + 20, y: flyY - h, w: 34, h, passed: false, flap: Math.random() * 10 };
    } else if (type === "goomba") {
      const h = 34;
      ob = { type, x: W + 20, y: GROUND_Y - h, w: 32, h, passed: false, bob: Math.random() * 10 };
    }
    obstacles.push(ob);
  }

  function spawnGemCluster() {
    const pattern = choice(["arcHigh", "rowLow", "rowMid"]);
    const count = 5;
    const spacing = 32;
    const baseX = W + 40;
    for (let i = 0; i < count; i++) {
      let y;
      if (pattern === "arcHigh") {
        const t = i / (count - 1);
        const arc = Math.sin(t * Math.PI);
        y = GROUND_Y - 40 - arc * 95;
      } else if (pattern === "rowLow") {
        y = GROUND_Y - 28;
      } else {
        y = GROUND_Y - 72;
      }
      gems.push({ x: baseX + i * spacing, y, r: 9, collected: false, spin: Math.random() * 10 });
    }
  }

  function maybeSpawnPipe(lvl) {
    if (pipeSpawnedForLevel || distance < lvl.pipeAt) return;
    const x = W + 30, w = 54;
    // Never plant the pipe over a hole — wait for solid ground to scroll in.
    if (gapOverlaps(x, w, 60)) return;
    pipes.push({ x, w, h: 92, used: false, inZone: false });
    pipeSpawnedForLevel = true;
    showToast("Warp pipe ahead — press ↓ to enter!", 2.6);
  }

  function generateBonusGems() {
    const arr = [];
    const groupCount = 3;
    for (let g = 0; g < groupCount; g++) {
      const startX = 260 + g * 300;
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        const arc = Math.sin(t * Math.PI);
        arr.push({ x: startX + i * 30, y: GROUND_Y - 50 - arc * 100, r: 10, collected: false, spin: Math.random() * 10 });
      }
    }
    bonus.gems = arr;
  }

  // ---------- Collision ----------
  function getPlayerBox() {
    const h = player.ducking ? DUCK_H : player.h;
    // player.y is the duck's feet; it rises while jumping.
    const y = player.y - h;
    return { x: player.x + 6, y: y + 4, w: player.w - 12, h: h - 4 };
  }

  function boxesOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  // ---------- Input ----------
  function doJump() {
    if (state !== "playing" && state !== "bonus") return;
    // Coyote time: still allow a jump just after running off a ledge.
    if ((player.grounded || player.coyote > 0) && !player.ducking) {
      player.vy = JUMP_VELOCITY;
      player.grounded = false;
      player.coyote = 0;
      player.squash = 1;
      sfx.jump();
      spawnDust(player.x + player.w / 2, GROUND_Y);
    }
  }
  function setDuck(v) {
    if (state !== "playing" && state !== "bonus") return;
    player.ducking = v && player.grounded;
  }
  function tryEnterPipe() {
    if (state === "playing" && activePipe && player.grounded) {
      enterPipe(activePipe);
      return true;
    }
    return false;
  }
  function onDuckPress() {
    if (!tryEnterPipe()) setDuck(true);
  }

  function spawnDust(x, y) {
    for (let i = 0; i < 6; i++) {
      particles.push({ x, y, vx: rand(-60, 60), vy: rand(-40, -10), life: 0.4, kind: "dust" });
    }
  }
  function spawnFeathers(x, y) {
    for (let i = 0; i < 10; i++) {
      particles.push({ x, y, vx: rand(-120, 120), vy: rand(-160, -40), life: 0.7, kind: "feather" });
    }
  }
  function spawnSplash(x, y) {
    for (let i = 0; i < 16; i++) {
      particles.push({ x: x + rand(-14, 14), y, vx: rand(-150, 150), vy: rand(-260, -80), life: 0.8, kind: "splash" });
    }
  }
  function spawnSparkle(x, y) {
    for (let i = 0; i < 8; i++) {
      particles.push({ x, y, vx: rand(-70, 70), vy: rand(-90, -20), life: 0.5, kind: "sparkle" });
    }
  }
  function spawnStarBurst(x, y) {
    for (let i = 0; i < 14; i++) {
      particles.push({ x, y, vx: rand(-140, 140), vy: rand(-200, -60), life: 0.9, kind: "star" });
    }
  }

  const JUMP_KEYS = new Set(["Space", "ArrowUp", "KeyW"]);
  const JUMP_KEY_VALUES = new Set([" ", "Spacebar", "ArrowUp", "Up", "w", "W"]);
  const DUCK_KEYS = new Set(["ArrowDown", "KeyS"]);
  const DUCK_KEY_VALUES = new Set(["ArrowDown", "Down", "s", "S"]);

  function handleKeydown(e) {
    if (JUMP_KEYS.has(e.code) || JUMP_KEY_VALUES.has(e.key) || e.keyCode === 32 || e.keyCode === 38) {
      e.preventDefault();
      doJump();
    } else if (DUCK_KEYS.has(e.code) || DUCK_KEY_VALUES.has(e.key) || e.keyCode === 40) {
      e.preventDefault();
      onDuckPress();
    } else if (e.code === "KeyP" || e.key === "p" || e.key === "P") {
      togglePause();
    } else if ((e.code === "KeyR" || e.key === "r" || e.key === "R") && (state === "gameover" || state === "win")) {
      startGame();
    }
  }
  function handleKeyup(e) {
    if (DUCK_KEYS.has(e.code) || DUCK_KEY_VALUES.has(e.key) || e.keyCode === 40) {
      setDuck(false);
    }
  }

  // Bind once on window: binding on document too made every key fire the
  // handler twice, which cancelled out toggles like pause.
  window.addEventListener("keydown", handleKeydown);
  window.addEventListener("keyup", handleKeyup);

  // touch controls
  el.btnJump.addEventListener("touchstart", (e) => { e.preventDefault(); doJump(); }, { passive: false });
  el.btnJump.addEventListener("mousedown", (e) => { e.preventDefault(); doJump(); });
  el.btnDuck.addEventListener("touchstart", (e) => { e.preventDefault(); onDuckPress(); }, { passive: false });
  el.btnDuck.addEventListener("touchend", (e) => { e.preventDefault(); setDuck(false); }, { passive: false });
  el.btnDuck.addEventListener("mousedown", (e) => { e.preventDefault(); onDuckPress(); });
  window.addEventListener("mouseup", () => setDuck(false));

  // tap/click canvas to jump too (touch and desktop mouse)
  canvas.addEventListener("touchstart", (e) => {
    if (state === "playing" || state === "bonus") { e.preventDefault(); doJump(); }
  }, { passive: false });
  canvas.addEventListener("mousedown", (e) => {
    if (state === "playing" || state === "bonus") { e.preventDefault(); doJump(); }
    canvas.focus();
  });

  function togglePause() {
    if (state === "playing" || state === "bonus") {
      prevStateBeforePause = state;
      state = "paused";
      showOverlay(el.pauseOverlay);
    } else if (state === "paused") {
      state = prevStateBeforePause;
      showOverlay(null);
      lastTime = performance.now();
    }
  }

  // ---------- Buttons ----------
  el.startBtn.addEventListener("click", () => { ensureAudio(); startGame(); canvas.focus(); });
  el.resumeBtn.addEventListener("click", togglePause);
  el.nextLevelBtn.addEventListener("click", nextLevel);
  el.restartBtn.addEventListener("click", startGame);
  el.winRestartBtn.addEventListener("click", startGame);

  function startGame() {
    resetGameFull();
    state = "playing";
    showOverlay(null);
    updateHUD();
    lastTime = performance.now();
  }

  function nextLevel() {
    levelIndex++;
    resetLevelRuntime();
    state = "playing";
    showOverlay(null);
    updateHUD();
    lastTime = performance.now();
  }

  function loseLife() {
    if (!INFINITE_LIVES) lives--;
    player.invuln = 1.4;
    sfx.hit();
    spawnFeathers(player.x + player.w / 2, player.y - player.h / 2);
    updateHUD();
    if (!INFINITE_LIVES && lives <= 0) {
      endGame();
    }
  }

  function saveBestScore() {
    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem(BEST_KEY, String(bestScore));
    }
  }

  function endGame() {
    state = "gameover";
    sfx.gameover();
    saveBestScore();
    el.gameoverTitle.textContent = "Game Over";
    el.gameoverScore.textContent = "Score: " + score;
    el.gameoverBest.textContent = "Best: " + bestScore;
    showOverlay(el.gameoverOverlay);
  }

  function completeLevel() {
    score += LEVEL_STAR_BONUS;
    spawnStarBurst(player.x + player.w / 2, player.y - player.h);
    saveBestScore();
    if (levelIndex >= LEVELS.length - 1) {
      score += WIN_STAR_BONUS;
      state = "win";
      sfx.levelup();
      saveBestScore();
      el.winScore.textContent = "Score: " + score;
      showOverlay(el.winOverlay);
    } else {
      state = "levelComplete";
      sfx.levelup();
      el.levelCompleteTitle.textContent = currentLevel().name + " Complete!";
      el.levelCompleteScore.textContent = "Score: " + score + "  (+" + LEVEL_STAR_BONUS + " star bonus)";
      showOverlay(el.levelCompleteOverlay);
    }
  }

  // ---------- Pipe / bonus room ----------
  function enterPipe(pipe) {
    pipe.used = true;
    activePipe = null;
    state = "bonus";
    sfx.warp();
    bonus = { progress: 0, goal: 1100, speed: 260 };
    generateBonusGems();
    resetPlayer();
    showToast("Bonus Room! Grab the gems!", 2.2);
  }

  function exitBonus() {
    state = "playing";
    bonus = null;
    resetPlayer();
    sfx.warp();
    showToast("Back on track!", 1.6);
  }

  // ---------- Falling into a gap ----------
  function fallInPit(pit) {
    if (pit.water) {
      sfx.splash();
      spawnSplash(player.x + player.w / 2, WATER_SURFACE);
    }
    // Remove the gap so the duck respawns on solid ground instead of
    // dropping through the same hole again.
    gaps = gaps.filter(g => g !== pit);
    player.y = GROUND_Y;
    player.vy = 0;
    player.grounded = true;
    player.ducking = false;
    loseLife();
  }

  // ---------- Shared player physics ----------
  function updatePlayerPhysics(dt) {
    // Gaps only exist on the main track, never in the bonus room.
    const pit = state === "playing" ? gapUnderFeet() : null;

    // Run off the edge of a ledge, opening the coyote-time window.
    if (player.grounded && pit) {
      player.grounded = false;
      player.ducking = false;
      player.coyote = COYOTE_TIME;
    }

    if (!player.grounded) {
      if (player.coyote > 0) player.coyote = Math.max(0, player.coyote - dt);
      player.vy += GRAVITY * dt;
      player.y += player.vy * dt;

      if (pit) {
        // Falling through the hole: water kills at the surface, a dry pit
        // once the duck has dropped out of sight.
        if (player.y >= (pit.water ? WATER_SURFACE : PIT_BOTTOM)) {
          fallInPit(pit);
        }
      } else if (player.y >= GROUND_Y) {
        player.y = GROUND_Y;
        player.vy = 0;
        player.grounded = true;
        player.squash = 1;
        spawnDust(player.x + player.w / 2, GROUND_Y);
      }
    }
    if (player.squash > 0) player.squash = Math.max(0, player.squash - dt * 4);
    player.runCycle += dt * (player.grounded ? 10 : 0);
    if (player.invuln > 0) player.invuln -= dt;
  }

  // ---------- Update (main track) ----------
  let lastTime = performance.now();

  function update(dt) {
    const lvl = currentLevel();
    const speed = lvl.speed;

    distance += speed * dt;
    groundScrollX -= speed * dt;

    clouds.forEach(c => {
      c.x -= c.speed * dt;
      if (c.x < -80) { c.x = W + 80; c.y = 20 + Math.random() * 90; }
    });
    hills.forEach(h => {
      h.x -= speed * 0.25 * dt;
      if (h.x < -h.w) h.x += hills.length * 260;
    });

    // Scroll and spawn gaps before physics, so the ledge check below uses
    // this frame's positions.
    for (let i = gaps.length - 1; i >= 0; i--) {
      const g = gaps[i];
      g.x -= speed * dt;
      g.wave += dt * 3;
      if (g.x + g.w < -40) gaps.splice(i, 1);
    }
    gapSpawnTimer -= dt;
    if (gapSpawnTimer <= 0) {
      // If placement was blocked (pipe or another gap too close), retry soon.
      gapSpawnTimer = spawnGap() ? rand(3.4, 6.2) : 0.6;
    }

    updatePlayerPhysics(dt);

    // spawn obstacles
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnObstacle();
      spawnTimer = rand(lvl.spawnMin, lvl.spawnMax);
    }

    // spawn gem clusters
    gemSpawnTimer -= dt;
    if (gemSpawnTimer <= 0) {
      spawnGemCluster();
      gemSpawnTimer = rand(2.2, 3.6);
    }

    // spawn the level's warp pipe once
    maybeSpawnPipe(lvl);

    // move obstacles + collision
    const pBox = getPlayerBox();
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const ob = obstacles[i];
      ob.x -= speed * dt;
      if (ob.type === "bird") ob.flap += dt * 12;
      if (ob.type === "goomba") ob.bob += dt * 8;

      if (!ob.passed && ob.x + ob.w < player.x) {
        ob.passed = true;
        obstaclesPassed++;
        score += 5;
        sfx.point();
      }

      if (ob.x < -60) {
        obstacles.splice(i, 1);
        continue;
      }

      if (player.invuln <= 0) {
        const obBox = { x: ob.x, y: ob.y, w: ob.w, h: ob.h };
        if (boxesOverlap(pBox, obBox)) {
          obstacles.splice(i, 1);
          loseLife();
        }
      }
    }

    // move + collect gems
    for (let i = gems.length - 1; i >= 0; i--) {
      const g = gems[i];
      g.x -= speed * dt;
      g.spin += dt * 4;
      if (g.x < -30) { gems.splice(i, 1); continue; }
      const gemBox = { x: g.x - g.r, y: g.y - g.r, w: g.r * 2, h: g.r * 2 };
      if (!g.collected && boxesOverlap(pBox, gemBox)) {
        g.collected = true;
        gemsCollected++;
        score += 10;
        sfx.coin();
        spawnSparkle(g.x, g.y);
        gems.splice(i, 1);
      }
    }

    // move pipes + track the enterable one
    activePipe = null;
    for (let i = pipes.length - 1; i >= 0; i--) {
      const p = pipes[i];
      p.x -= speed * dt;
      if (p.x < -100) { pipes.splice(i, 1); continue; }
      const zoneLeft = p.x - PIPE_TRIGGER_PAD;
      const zoneRight = p.x + p.w + PIPE_TRIGGER_PAD;
      p.inZone = !p.used && player.grounded && player.x + player.w > zoneLeft && player.x < zoneRight;
      if (p.inZone) activePipe = p;
    }

    updateParticles(dt);

    // score from distance
    score = Math.max(score, Math.floor(distance / 10) + obstaclesPassed * 5 + gemsCollected * 10);
    el.scoreLabel.textContent = "Score: " + score;
    el.gemLabel.textContent = "💎 " + gemsCollected;

    if (toast) { toast.life -= dt; if (toast.life <= 0) toast = null; }

    // level goal check
    if (distance >= lvl.goal) {
      completeLevel();
    }
  }

  function updateBonus(dt) {
    bonus.progress += bonus.speed * dt;
    groundScrollX -= bonus.speed * dt;

    updatePlayerPhysics(dt);

    const pBox = getPlayerBox();
    for (let i = bonus.gems.length - 1; i >= 0; i--) {
      const g = bonus.gems[i];
      g.x -= bonus.speed * dt;
      g.spin += dt * 4;
      if (!g.collected) {
        const gemBox = { x: g.x - g.r, y: g.y - g.r, w: g.r * 2, h: g.r * 2 };
        if (boxesOverlap(pBox, gemBox)) {
          g.collected = true;
          gemsCollected++;
          score += 25;
          sfx.coin();
          spawnSparkle(g.x, g.y);
          bonus.gems.splice(i, 1);
        }
      }
    }

    updateParticles(dt);

    el.scoreLabel.textContent = "Score: " + score;
    el.gemLabel.textContent = "💎 " + gemsCollected;

    if (toast) { toast.life -= dt; if (toast.life <= 0) toast = null; }

    if (bonus.progress >= bonus.goal) {
      exitBonus();
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 300 * dt;
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  // ---------- Drawing ----------
  function drawSkyBase(topColor, bottomColor) {
    ctx.clearRect(0, 0, W, H);
    const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    sky.addColorStop(0, topColor);
    sky.addColorStop(1, bottomColor);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, GROUND_Y + 4);
  }

  function drawBackground() {
    drawSkyBase("#7ec8f2", "#d9f2ff");

    ctx.fillStyle = "rgba(255, 250, 200, 0.9)";
    ctx.beginPath();
    ctx.arc(700, 60, 34, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,0.85)";
    clouds.forEach(c => drawCloud(c.x, c.y, c.s));

    ctx.fillStyle = "#8fce8f";
    hills.forEach(h => {
      ctx.beginPath();
      ctx.ellipse(h.x + h.w / 2, GROUND_Y + 6, h.w / 2, h.h, 0, Math.PI, 0, true);
      ctx.fill();
    });

    drawGround("#c9a468", "#7cc576");
    drawGaps();
  }

  // Carve the pits out of the ground that was just drawn.
  function drawGaps() {
    gaps.forEach(g => {
      // Open chasm: sky at the lip fading to dark at the bottom.
      const pit = ctx.createLinearGradient(0, GROUND_Y, 0, H);
      pit.addColorStop(0, "#8fa9bb");
      pit.addColorStop(0.35, "#3d4a5a");
      pit.addColorStop(1, "#141a24");
      ctx.fillStyle = pit;
      ctx.fillRect(g.x, GROUND_Y, g.w, GROUND_H);

      if (g.water) {
        const top = WATER_SURFACE;
        const wh = H - top;
        const water = ctx.createLinearGradient(0, top, 0, H);
        water.addColorStop(0, "#ff9ed2");
        water.addColorStop(1, "#b3266f");
        ctx.fillStyle = water;
        ctx.fillRect(g.x, top, g.w, wh);

        // rippling surface
        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let x = 0; x <= g.w; x += 4) {
          const y = top + Math.sin((x / 16) + g.wave) * 2.2;
          if (x === 0) ctx.moveTo(g.x + x, y);
          else ctx.lineTo(g.x + x, y);
        }
        ctx.stroke();

        // glints
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        for (let i = 0; i < 3; i++) {
          const gx = g.x + ((i * 37 + g.wave * 9) % Math.max(1, g.w - 10)) + 5;
          ctx.fillRect(gx, top + 9 + (i % 2) * 7, 6, 2);
        }
      }

      // grass lip + earth walls on both edges
      ctx.fillStyle = "#5c4a2e";
      ctx.fillRect(g.x - 3, GROUND_Y, 3, GROUND_H);
      ctx.fillRect(g.x + g.w, GROUND_Y, 3, GROUND_H);
      ctx.fillStyle = "#7cc576";
      ctx.fillRect(g.x - 6, GROUND_Y, 6, 10);
      ctx.fillRect(g.x + g.w, GROUND_Y, 6, 10);
    });
  }

  function drawBonusBackground() {
    drawSkyBase("#241a4e", "#4a2f7a");

    // distant sparkles
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    for (let i = 0; i < 10; i++) {
      const x = (i * 97 + (animTime * 20)) % W;
      const y = 20 + (i * 53) % 180;
      ctx.fillRect(x, y, 2, 2);
    }

    drawGround("#5b3a86", "#8a5fc4");

    // brick pattern
    ctx.strokeStyle = "rgba(0,0,0,0.2)";
    ctx.lineWidth = 2;
    const brickW = 40, brickH = 14;
    let offset = ((groundScrollX % brickW) + brickW) % brickW;
    for (let row = 0; row < 2; row++) {
      const y = GROUND_Y + 12 + row * brickH;
      const rowOffset = row % 2 === 0 ? offset : offset + brickW / 2;
      for (let x = -rowOffset; x < W; x += brickW) {
        ctx.strokeRect(x, y, brickW, brickH);
      }
    }
  }

  function drawGround(dirtColor, grassColor) {
    ctx.fillStyle = dirtColor;
    ctx.fillRect(0, GROUND_Y, W, GROUND_H);
    ctx.fillStyle = grassColor;
    ctx.fillRect(0, GROUND_Y, W, 10);

    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 3;
    const dashSpacing = 40;
    let offset = ((groundScrollX % dashSpacing) + dashSpacing) % dashSpacing;
    for (let x = -offset; x < W; x += dashSpacing) {
      ctx.beginPath();
      ctx.moveTo(x, GROUND_Y + 24);
      ctx.lineTo(x + 18, GROUND_Y + 24);
      ctx.stroke();
    }
  }

  function drawCloud(x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.arc(18, -6, 12, 0, Math.PI * 2);
    ctx.arc(-16, 4, 12, 0, Math.PI * 2);
    ctx.arc(6, 6, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawObstacle(ob) {
    if (ob.type === "rock" || ob.type === "tallrock") {
      ctx.fillStyle = ob.type === "tallrock" ? "#3f7d4f" : "#4c9a5b";
      const x = ob.x, y = ob.y, w = ob.w, h = ob.h;
      ctx.fillRect(x + w * 0.3, y, w * 0.4, h);
      ctx.fillRect(x, y + h * 0.35, w * 0.35, h * 0.22);
      ctx.fillRect(x + w * 0.65, y + h * 0.15, w * 0.35, h * 0.22);
      ctx.strokeStyle = "rgba(0,0,0,0.25)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + w * 0.3, y, w * 0.4, h);
    } else if (ob.type === "bird") {
      const flapY = Math.sin(ob.flap) * 6;
      ctx.fillStyle = "#5b4636";
      ctx.beginPath();
      ctx.ellipse(ob.x + ob.w / 2, ob.y + ob.h / 2, ob.w / 2, ob.h / 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#3d2e22";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(ob.x + ob.w * 0.2, ob.y + ob.h / 2);
      ctx.lineTo(ob.x + ob.w * 0.05, ob.y + ob.h / 2 - 14 - flapY);
      ctx.moveTo(ob.x + ob.w * 0.8, ob.y + ob.h / 2);
      ctx.lineTo(ob.x + ob.w * 0.95, ob.y + ob.h / 2 - 14 - flapY);
      ctx.stroke();
      ctx.fillStyle = "#e8a33d";
      ctx.beginPath();
      ctx.moveTo(ob.x + ob.w, ob.y + ob.h / 2);
      ctx.lineTo(ob.x + ob.w + 10, ob.y + ob.h / 2 - 3);
      ctx.lineTo(ob.x + ob.w, ob.y + ob.h / 2 + 4);
      ctx.fill();
    } else if (ob.type === "goomba") {
      const bob = Math.sin(ob.bob) * 2;
      const cx = ob.x + ob.w / 2, cy = ob.y + ob.h / 2 + bob;
      ctx.fillStyle = "#8a5a3c";
      ctx.beginPath();
      ctx.ellipse(cx, cy, ob.w / 2, ob.h / 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      // feet
      ctx.fillStyle = "#4a2f1e";
      ctx.beginPath();
      ctx.ellipse(cx - ob.w * 0.28, ob.y + ob.h - 3, 7, 5, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + ob.w * 0.28, ob.y + ob.h - 3, 7, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      // eyes
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.ellipse(cx - 7, cy - 4, 6, 7, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + 7, cy - 4, 6, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#2b1d00";
      ctx.beginPath();
      ctx.arc(cx - 7, cy - 2, 2.6, 0, Math.PI * 2);
      ctx.arc(cx + 7, cy - 2, 2.6, 0, Math.PI * 2);
      ctx.fill();
      // angry eyebrows
      ctx.strokeStyle = "#2b1d00";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx - 13, cy - 11);
      ctx.lineTo(cx - 3, cy - 7);
      ctx.moveTo(cx + 13, cy - 11);
      ctx.lineTo(cx + 3, cy - 7);
      ctx.stroke();
    }
  }

  function drawGem(g) {
    ctx.save();
    ctx.translate(g.x, g.y);
    const s = 1 + Math.sin(g.spin) * 0.12;
    ctx.scale(s, s);
    ctx.rotate(Math.sin(g.spin * 0.5) * 0.15);
    const grad = ctx.createLinearGradient(0, -g.r, 0, g.r);
    grad.addColorStop(0, "#baf3ff");
    grad.addColorStop(0.5, "#3fc6ff");
    grad.addColorStop(1, "#1770b8");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -g.r * 1.3);
    ctx.lineTo(g.r, 0);
    ctx.lineTo(0, g.r * 1.3);
    ctx.lineTo(-g.r, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.ellipse(-g.r * 0.25, -g.r * 0.4, g.r * 0.22, g.r * 0.35, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPipe(p) {
    const bodyColor = "#2f9e44";
    const rimColor = "#37b24d";
    const x = p.x, w = p.w, h = p.h, y = GROUND_Y - h;
    ctx.fillStyle = bodyColor;
    ctx.fillRect(x, y + 18, w, h - 18);
    ctx.fillStyle = rimColor;
    ctx.fillRect(x - 6, y, w + 12, 22);
    ctx.strokeStyle = "rgba(0,0,0,0.25)";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 6, y, w + 12, 22);
    ctx.strokeRect(x, y + 18, w, h - 18);
    // highlight stripe
    ctx.fillStyle = "rgba(255,255,255,0.18)";
    ctx.fillRect(x + w * 0.15, y + 22, w * 0.18, h - 24);

    if (p.inZone) {
      const bounce = Math.abs(Math.sin(animTime * 6)) * 8;
      ctx.save();
      ctx.fillStyle = "#fff3b0";
      ctx.strokeStyle = "#a97800";
      ctx.lineWidth = 2;
      ctx.font = "bold 20px sans-serif";
      ctx.textAlign = "center";
      const tx = x + w / 2, ty = y - 14 - bounce;
      ctx.strokeText("▼", tx, ty);
      ctx.fillText("▼", tx, ty);
      ctx.font = "bold 12px sans-serif";
      ctx.fillStyle = "#2b1d00";
      ctx.fillText("Press ↓", tx, y - 30 - bounce);
      ctx.restore();
    }
  }

  function drawDuck() {
    const h = player.ducking ? DUCK_H : player.h;
    const w = player.ducking ? player.w + 10 : player.w;
    // player.y is the duck's feet, so it follows the jump arc.
    const baseY = player.y;
    // Only squash on the ground; in mid-air it would fight the jump arc.
    const squashY = player.grounded ? player.squash * 4 : 0;
    const x = player.x;
    const y = baseY - h + squashY;

    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);

    const flashing = player.invuln > 0 && Math.floor(player.invuln * 12) % 2 === 0;
    ctx.globalAlpha = flashing ? 0.35 : 1;

    if (player.grounded) {
      const legPhase = Math.sin(player.runCycle);
      ctx.strokeStyle = "#e8a33d";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-8, h / 2 - 4);
      ctx.lineTo(-8 + legPhase * 6, h / 2 + 10);
      ctx.moveTo(8, h / 2 - 4);
      ctx.lineTo(8 - legPhase * 6, h / 2 + 10);
      ctx.stroke();
    }

    ctx.fillStyle = "#ffd23f";
    ctx.beginPath();
    ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f0b429";
    ctx.beginPath();
    ctx.ellipse(-w * 0.08, h * 0.05, w * 0.28, h * 0.32, 0.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffd23f";
    ctx.beginPath();
    ctx.arc(w * 0.32, -h * 0.32, h * 0.32, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ff8c1a";
    ctx.beginPath();
    ctx.moveTo(w * 0.32 + h * 0.28, -h * 0.32);
    ctx.lineTo(w * 0.32 + h * 0.55, -h * 0.26);
    ctx.lineTo(w * 0.32 + h * 0.28, -h * 0.18);
    ctx.fill();

    ctx.fillStyle = "#2b1d00";
    ctx.beginPath();
    ctx.arc(w * 0.38, -h * 0.4, 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawParticles() {
    particles.forEach(p => {
      const alpha = Math.max(0, p.life / 0.7);
      if (p.kind === "dust") {
        ctx.fillStyle = `rgba(180,150,100,${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "feather") {
        ctx.fillStyle = `rgba(255,255,255,${alpha})`;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.vx * 0.01);
        ctx.fillRect(-3, -1.5, 6, 3);
        ctx.restore();
      } else if (p.kind === "sparkle") {
        ctx.fillStyle = `rgba(63, 198, 255, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "splash") {
        ctx.fillStyle = `rgba(255, 143, 200, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "star") {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.x * 0.02);
        ctx.strokeStyle = `rgba(255, 210, 63, ${alpha})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-4, 0); ctx.lineTo(4, 0);
        ctx.moveTo(0, -4); ctx.lineTo(0, 4);
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  function drawProgressBar() {
    const showingBonus = viewState() === "bonus" && bonus;
    let pct;
    if (showingBonus) {
      pct = Math.min(1, bonus.progress / bonus.goal);
    } else {
      pct = Math.min(1, distance / currentLevel().goal);
    }
    const barW = W - 40;
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(20, 8, barW, 8);
    ctx.fillStyle = showingBonus ? "#3fc6ff" : "#ffd23f";
    ctx.fillRect(20, 8, barW * pct, 8);
    ctx.strokeStyle = "rgba(0,0,0,0.4)";
    ctx.lineWidth = 1;
    ctx.strokeRect(20, 8, barW, 8);
  }

  function drawToast() {
    if (!toast) return;
    const alpha = Math.min(1, toast.life / 0.4);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    const tw = ctx.measureText(toast.text).width + 28;
    ctx.fillStyle = "rgba(20,20,30,0.72)";
    ctx.beginPath();
    ctx.roundRect(W / 2 - tw / 2, 40, tw, 34, 17);
    ctx.fill();
    ctx.fillStyle = "#ffd23f";
    ctx.fillText(toast.text, W / 2, 63);
    ctx.restore();
  }

  // While paused, keep drawing whichever world we paused in.
  function viewState() {
    return state === "paused" ? prevStateBeforePause : state;
  }

  function render() {
    const view = viewState();
    if (view === "bonus" && bonus) {
      drawBonusBackground();
      bonus.gems.forEach(drawGem);
      drawDuck();
      drawParticles();
      drawProgressBar();
      drawToast();
    } else {
      drawBackground();
      pipes.forEach(drawPipe);
      gems.forEach(drawGem);
      obstacles.forEach(drawObstacle);
      drawDuck();
      drawParticles();
      if (view === "playing" || view === "levelComplete") drawProgressBar();
      drawToast();
    }
  }

  // ---------- Main loop ----------
  function loop(now) {
    const dt = Math.min(0.033, (now - lastTime) / 1000);
    lastTime = now;
    animTime += dt;

    if (state === "playing") {
      update(dt);
    } else if (state === "bonus") {
      updateBonus(dt);
    }
    render();

    requestAnimationFrame(loop);
  }

  updateHUD();
  render();
  requestAnimationFrame(loop);
})();
