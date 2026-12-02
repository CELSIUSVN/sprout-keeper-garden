/* Sprout Keeper — a cozy garden arcade.
 *
 * You are the keeper of a little hillside garden. Plant seeds, keep them
 * watered, shoo the pests, and harvest before the season ends. Five spring
 * days, three hearts of garden health, and as many coins as you can grow.
 *
 * Original game: idea, art, names and code are all our own. No assets are
 * loaded from anywhere — every sprite is drawn with canvas paths, and every
 * sound is synthesized with WebAudio. Plays fully offline.
 */

'use strict';

(function () {
  // ---------------------------------------------------------------- utils
  var W = 1280, H = 800;
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rr(x, y, w, h, r) { // rounded rect path
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function circle(x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }
  function ellipse(x, y, rx, ry) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); }

  // Deterministic RNG for the screenshot demo states; gameplay uses Math.random.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ------------------------------------------------------------------ data
  var CROPS = {
    carrot: {
      name: 'Carrot', plural: 'Carrots', price: 3, value: 5, stages: 3,
      growPerStage: 5.5, leaf: '#3fae5a', body: '#ff8c2f', deep: '#e56d12',
      blurb: 'Quick and cheerful. Ready in a blink.',
    },
    tomato: {
      name: 'Tomato', plural: 'Tomatoes', price: 6, value: 12, stages: 4,
      growPerStage: 7, leaf: '#2f9e4f', body: '#e5383b', deep: '#b4232a',
      blurb: 'A bushy classic. Worth the wait.',
    },
    pumpkin: {
      name: 'Pumpkin', plural: 'Pumpkins', price: 12, value: 25, stages: 5,
      growPerStage: 8, leaf: '#3f9e4d', body: '#ff9e1b', deep: '#e07b00',
      blurb: 'Slow, heavy, and worth a fortune.',
    },
  };
  var CROP_KEYS = ['carrot', 'tomato', 'pumpkin'];

  var TOOLS = {
    can:    { name: 'Watering Can', key: '4', hint: 'Click a crop to water it' },
    glove:  { name: 'Harvest Glove', key: '5', hint: 'Click a ripe crop to harvest' },
    spray:  { name: 'Bug Spray', key: '6', hint: 'Click a pest to shoo it away' },
  };
  var TOOL_KEYS = ['can', 'glove', 'spray'];

  var DAYS_IN_SEASON = 5;
  var DAY_SECONDS = 45;
  var COLS = 6, ROWS = 4;
  var PLOT = 158, GAP = 14;
  var GRID_X = 218, GRID_Y = 86;

  // --------------------------------------------------------------- state
  function freshState() {
    return {
      screen: 'menu',           // menu | playing | dayEnd | over
      day: 1,
      timeLeft: DAY_SECONDS,
      coins: 20,
      earned: 0,
      hearts: 3,
      tool: 'can',
      seed: 'carrot',
      seeds: { carrot: 6, tomato: 4, pumpkin: 2 },
      harvest: { carrot: 0, tomato: 0, pumpkin: 0 },
      squished: 0,
      planted: 0,
      lost: 0,
      plots: [],
      pests: [],
      pestTimer: 7,
      clouds: [],
      butterflies: [],
      droplets: [],
      sparkles: [],
      toast: '',
      toastT: 0,
      message: '',
      messageT: 0,
      dayStats: { harvested: 0, earned: 0 },
      overReason: '',
      muted: false,
      t: 0,
    };
  }

  var S = freshState();
  for (var r = 0; r < ROWS; r++) {
    for (var c = 0; c < COLS; c++) {
      S.plots.push({
        col: c, row: r, x: GRID_X + c * (PLOT + GAP), y: GRID_Y + r * (PLOT + GAP),
        crop: null,      // crop key
        stage: 0,        // 0..stages (stages = mature)
        growth: 0,       // progress inside current stage, 0..1
        water: 0,        // 0..100
        dryT: 0,         // seconds with no water while growing
        wilted: false,
        wiltT: 0,
        wobble: 0,
      });
    }
  }
  function plotAt(col, row) { return S.plots[row * COLS + col]; }

  // Decorative sky life (seeded so screenshots are stable).
  (function seedSky() {
    var rng = mulberry32(20261203);
    for (var i = 0; i < 5; i++) {
      S.clouds.push({ x: rng() * W, y: 30 + rng() * 90, s: 0.7 + rng() * 0.7, v: 4 + rng() * 5 });
    }
    for (var j = 0; j < 3; j++) {
      S.butterflies.push({ x: 300 + rng() * 700, y: 200 + rng() * 300, ph: rng() * 6.28, hue: ['#ff9ff3', '#feca57', '#48dbfb'][j] });
    }
  })();

  // -------------------------------------------------------------- audio
  var AC = null;
  function audio() {
    if (S.muted) return null;
    try {
      if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      return AC;
    } catch (e) { return null; }
  }
  function blip(freq, dur, type, vol, slide) {
    var ac = audio(); if (!ac) return;
    try {
      var o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), ac.currentTime + dur);
      g.gain.setValueAtTime(vol || 0.08, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
      o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + dur + 0.02);
    } catch (e) { /* sound is optional */ }
  }
  function sfx(name) {
    if (name === 'plant') { blip(320, 0.09, 'triangle', 0.09, 520); }
    else if (name === 'water') { blip(700, 0.16, 'sine', 0.05, 300); blip(900, 0.12, 'sine', 0.04, 400); }
    else if (name === 'harvest') { blip(523, 0.1, 'triangle', 0.09); setTimeout(function () { blip(659, 0.1, 'triangle', 0.09); }, 70); setTimeout(function () { blip(784, 0.16, 'triangle', 0.1); }, 140); }
    else if (name === 'squish') { blip(220, 0.12, 'square', 0.06, 90); }
    else if (name === 'hurt') { blip(180, 0.25, 'sawtooth', 0.07, 70); }
    else if (name === 'coin') { blip(988, 0.08, 'sine', 0.07); setTimeout(function () { blip(1319, 0.14, 'sine', 0.07); }, 60); }
    else if (name === 'day') { blip(392, 0.12, 'triangle', 0.08); setTimeout(function () { blip(523, 0.12, 'triangle', 0.08); }, 110); setTimeout(function () { blip(659, 0.2, 'triangle', 0.08); }, 220); }
    else if (name === 'click') { blip(600, 0.05, 'triangle', 0.05); }
  }

  // --------------------------------------------------------- demo states
  // ?shot=menu | play | harvest | gameover — frozen, deterministic renders
  // of real game states, used for the entry screenshots.
  var params = new URLSearchParams(window.location.search);
  var shot = params.get('shot') || '';
  var DEMO = shot !== '';

  function demoPlant(col, row, crop, stage, water, growth) {
    var p = plotAt(col, row);
    p.crop = crop; p.stage = stage; p.growth = growth || 0;
    p.water = water; p.wilted = false; p.dryT = 0; p.wiltT = 0;
  }
  function demoPest(col, row, kind) {
    var p = plotAt(col, row);
    S.pests.push({ plot: p, kind: kind || 'snail', x: p.x + PLOT / 2, y: p.y + PLOT / 2, eatT: 6, wob: Math.random() * 6 });
  }

  function applyDemo() {
    if (shot === 'menu') { S.screen = 'menu'; return; }
    if (shot === 'play') {
      S.screen = 'playing'; S.day = 2; S.timeLeft = 26; S.coins = 47; S.earned = 47;
      S.hearts = 3; S.tool = 'can'; S.seed = 'tomato'; S.planted = 12;
      S.seeds = { carrot: 4, tomato: 3, pumpkin: 2 };
      S.harvest = { carrot: 3, tomato: 1, pumpkin: 0 };
      demoPlant(0, 0, 'carrot', 1, 70, 0.4);
      demoPlant(1, 0, 'carrot', 3, 40, 0);       // mature carrot
      demoPlant(2, 0, 'tomato', 2, 85, 0.6);
      demoPlant(3, 0, 'tomato', 4, 30, 0);       // mature tomato
      demoPlant(4, 0, 'pumpkin', 2, 60, 0.2);
      demoPlant(5, 0, 'pumpkin', 1, 90, 0.8);
      demoPlant(0, 1, 'carrot', 0, 55, 0.3);     // fresh seed
      demoPlant(1, 1, 'tomato', 1, 20, 0.5);
      demoPlant(2, 1, 'carrot', 2, 75, 0.7);
      demoPlant(3, 1, 'pumpkin', 3, 45, 0.4);
      demoPlant(4, 1, 'tomato', 3, 65, 0.9);
      demoPlant(0, 2, 'pumpkin', 5, 35, 0);      // mature pumpkin
      demoPlant(1, 2, 'carrot', 2, 80, 0.1);
      demoPlant(3, 2, 'tomato', 0, 50, 0.6);
      demoPlant(4, 2, 'carrot', 3, 25, 0);       // mature carrot
      demoPlant(2, 3, 'tomato', 2, 70, 0.3);
      demoPlant(5, 3, 'pumpkin', 4, 55, 0.5);
      demoPest(5, 1, 'aphid');
      S.toast = 'Watered the tomatoes!';
      S.toastT = 99;
      return;
    }
    if (shot === 'harvest') {
      S.screen = 'playing'; S.day = 4; S.timeLeft = 18; S.coins = 132; S.earned = 132;
      S.hearts = 2; S.tool = 'glove'; S.seed = 'pumpkin'; S.planted = 24;
      S.seeds = { carrot: 2, tomato: 2, pumpkin: 1 };
      S.harvest = { carrot: 9, tomato: 5, pumpkin: 2 };
      S.squished = 6;
      demoPlant(0, 0, 'carrot', 3, 30, 0);
      demoPlant(1, 0, 'tomato', 4, 45, 0);
      demoPlant(2, 0, 'pumpkin', 5, 20, 0);
      demoPlant(3, 0, 'carrot', 3, 60, 0);
      demoPlant(4, 0, 'tomato', 4, 35, 0);
      demoPlant(5, 0, 'pumpkin', 5, 50, 0);
      demoPlant(0, 1, 'carrot', 3, 25, 0);
      demoPlant(1, 1, 'pumpkin', 5, 40, 0);
      demoPlant(2, 1, 'tomato', 4, 55, 0);
      demoPlant(3, 1, 'carrot', 2, 70, 0.5);
      demoPlant(4, 1, 'tomato', 3, 65, 0.8);
      demoPlant(5, 1, 'carrot', 3, 30, 0);
      demoPlant(0, 2, 'tomato', 4, 40, 0);
      demoPlant(1, 2, 'pumpkin', 4, 60, 0.6);
      demoPlant(2, 2, 'carrot', 3, 35, 0);
      demoPlant(4, 2, 'pumpkin', 5, 45, 0);
      demoPlant(5, 2, 'tomato', 4, 25, 0);
      demoPlant(1, 3, 'carrot', 3, 50, 0);
      demoPlant(3, 3, 'tomato', 4, 30, 0);
      demoPlant(4, 3, 'pumpkin', 5, 55, 0);
      demoPest(2, 3, 'snail');
      S.toast = 'Golden harvest! +25 coins';
      S.toastT = 99;
      return;
    }
    if (shot === 'gameover') {
      S.screen = 'over'; S.overReason = 'season';
      S.day = 5; S.coins = 248; S.earned = 248; S.hearts = 2;
      S.harvest = { carrot: 14, tomato: 6, pumpkin: 3 };
      S.squished = 9; S.planted = 31; S.lost = 2;
      S.seeds = { carrot: 1, tomato: 0, pumpkin: 0 };
      return;
    }
  }

  // ------------------------------------------------------------ gameplay
  function toast(msg) { S.toast = msg; S.toastT = 3.2; }
  function loseHeart(why) {
    S.hearts -= 1; S.lost += 1; sfx('hurt');
    toast(why + '  —  lost a heart!');
    burst(640, 90, '#ff6b81', 14);
    if (S.hearts <= 0) endSeason('wilted');
  }
  function burst(x, y, color, n) {
    for (var i = 0; i < (n || 10); i++) {
      S.sparkles.push({
        x: x, y: y, vx: (Math.random() - 0.5) * 220, vy: -40 - Math.random() * 140,
        life: 0.7 + Math.random() * 0.4, t: 0, color: color, r: 2 + Math.random() * 3.5,
      });
    }
  }
  function addDroplets(p) {
    for (var i = 0; i < 12; i++) {
      S.droplets.push({
        x: p.x + 20 + Math.random() * (PLOT - 40), y: p.y - 10 - Math.random() * 30,
        vy: 260 + Math.random() * 120, t: 0, life: 0.55,
      });
    }
  }

  function plantAt(p) {
    if (p.crop) return;
    if (S.seeds[S.seed] <= 0) { toast('Out of ' + CROPS[S.seed].plural + ' seeds — buy more below!'); return; }
    S.seeds[S.seed] -= 1;
    p.crop = S.seed; p.stage = 0; p.growth = 0; p.water = 45; p.wilted = false; p.dryT = 0; p.wiltT = 0;
    S.planted += 1;
    sfx('plant');
    burst(p.x + PLOT / 2, p.y + PLOT / 2, '#7ee787', 8);
  }
  function waterAt(p) {
    if (!p.crop) { toast('Plant a seed here first!'); return; }
    if (p.water >= 99) { toast('This plot is already soaked!'); return; }
    p.water = 100; p.wilted = false; p.wiltT = 0; p.dryT = 0;
    addDroplets(p);
    sfx('water');
  }
  function harvestAt(p) {
    if (!p.crop) return;
    var def = CROPS[p.crop];
    if (p.stage < def.stages) { toast(def.name + ' is still growing — water it!'); return; }
    S.coins += def.value; S.earned += def.value;
    S.harvest[p.crop] += 1; S.dayStats.harvested += 1; S.dayStats.earned += def.value;
    sfx('harvest');
    burst(p.x + PLOT / 2, p.y + PLOT / 2 - 10, '#ffd93d', 16);
    toast('Harvested a ' + def.name + '!  +' + def.value + ' coins');
    p.crop = null; p.stage = 0; p.growth = 0; p.water = 0; p.wilted = false;
  }
  function squishPest(pest) {
    S.coins += 1; S.earned += 1; S.squished += 1;
    sfx('squish');
    burst(pest.x, pest.y, '#b983ff', 12);
    toast('Pest shooed!  +1 coin');
    S.pests.splice(S.pests.indexOf(pest), 1);
  }

  function spawnPest() {
    var grown = S.plots.filter(function (p) { return p.crop && !p.wilted; });
    if (!grown.length) return;
    var maxPests = 1 + S.day;
    if (S.pests.length >= maxPests) return;
    var p = grown[Math.floor(Math.random() * grown.length)];
    var kind = Math.random() < 0.55 ? 'aphid' : 'snail';
    S.pests.push({ plot: p, kind: kind, x: p.x + PLOT / 2, y: p.y + PLOT / 2, eatT: 12, wob: Math.random() * 6 });
    toast(kind === 'aphid' ? 'Aphids! Click them to shoo!' : 'A snail is munching! Click it!');
  }

  function startDay(n) {
    S.day = n; S.timeLeft = DAY_SECONDS;
    S.dayStats = { harvested: 0, earned: 0 };
    S.pests = [];
    S.pestTimer = 8;
    S.seeds.carrot += 2; S.seeds.tomato += 1; S.seeds.pumpkin += 1;
    S.message = 'Day ' + n + ' of ' + DAYS_IN_SEASON;
    S.messageT = 2.6;
    toast('Morning! Fresh seeds arrived  (+2 carrot, +1 tomato, +1 pumpkin)');
    sfx('day');
  }

  function endSeason(reason) {
    S.screen = 'over'; S.overReason = reason;
    if (reason === 'season') sfx('coin'); else sfx('hurt');
  }

  function restart() {
    var muted = S.muted;
    var keep = freshState();
    keep.muted = muted;
    // Rebuild plots (freshState has none); keep the original plot objects.
    keep.plots = S.plots;
    S.plots.forEach(function (p) {
      p.crop = null; p.stage = 0; p.growth = 0; p.water = 0;
      p.wilted = false; p.dryT = 0; p.wiltT = 0;
    });
    S = keep;
    S.screen = 'playing';
    startDay(1);
    toast('A fresh spring morning — plant something!');
  }

  function update(dt) {
    S.t += dt;
    if (S.toastT > 0) S.toastT -= dt;
    if (S.messageT > 0) S.messageT -= dt;
    // Clouds + butterflies always drift.
    S.clouds.forEach(function (c) {
      c.x += c.v * dt; if (c.x > W + 90) c.x = -90;
    });
    S.butterflies.forEach(function (b) {
      b.ph += dt * 2;
      b.x += Math.sin(b.ph * 0.7) * 22 * dt;
      b.y += Math.cos(b.ph) * 14 * dt;
    });
    S.droplets = S.droplets.filter(function (d) { d.t += dt; d.y += d.vy * dt; return d.t < d.life; });
    S.sparkles = S.sparkles.filter(function (s) {
      s.t += dt; s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 320 * dt; return s.t < s.life;
    });
    if (S.screen !== 'playing') return;

    // Day clock.
    S.timeLeft -= dt;
    if (S.timeLeft <= 0) {
      if (S.day >= DAYS_IN_SEASON) { endSeason('season'); return; }
      S.screen = 'dayEnd';
      S.message = 'Day ' + S.day + ' done!';
      S.messageT = 2.4;
      setTimeout(function () {
        if (S.screen === 'dayEnd') { S.screen = 'playing'; startDay(S.day + 1); }
      }, 2400);
      return;
    }

    // Crops grow only while watered; dry soil wilts.
    S.plots.forEach(function (p) {
      if (!p.crop) return;
      var def = CROPS[p.crop];
      p.wobble += dt;
      if (p.water > 0) {
        p.water = Math.max(0, p.water - dt * 7);
        p.dryT = 0;
        if (p.stage < def.stages) {
          p.growth += dt / def.growPerStage;
          if (p.growth >= 1) {
            p.growth = 0; p.stage += 1;
            if (p.stage === def.stages) {
              burst(p.x + PLOT / 2, p.y + PLOT / 2 - 16, '#ffe066', 10);
              sfx('coin');
            }
          }
        }
      } else {
        p.dryT += dt;
        if (p.dryT > 12 && !p.wilted) { p.wilted = true; p.wiltT = 0; toast('A crop is wilting — water it!'); }
        if (p.wilted) {
          p.wiltT += dt;
          if (p.wiltT > 20) {
            var name = def.name;
            p.crop = null; p.stage = 0; p.growth = 0; p.wilted = false; p.wiltT = 0; p.dryT = 0;
            loseHeart('A ' + name + ' withered away');
          }
        }
      }
    });

    // Pests.
    S.pestTimer -= dt;
    if (S.pestTimer <= 0) { spawnPest(); S.pestTimer = 8 + Math.random() * 6 - Math.min(3, S.day); }
    S.pests = S.pests.filter(function (pest) {
      pest.wob += dt * 6;
      pest.eatT -= dt;
      if (pest.eatT <= 0) {
        var p = pest.plot;
        if (p.crop) {
          var name = CROPS[p.crop].name;
          p.crop = null; p.stage = 0; p.growth = 0; p.water = 0; p.wilted = false;
          loseHeart('A pest ate your ' + name);
        }
        return false;
      }
      return true;
    });
  }

  // ---------------------------------------------------------------- input
  var mouse = { x: -100, y: -100, inside: false };
  function toGame(e) {
    var r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
  }
  function hitBox(x, y, bx, by, bw, bh) { return x >= bx && x <= bx + bw && y >= by && y <= by + bh; }
  function plotAtPoint(x, y) {
    for (var i = 0; i < S.plots.length; i++) {
      var p = S.plots[i];
      if (hitBox(x, y, p.x, p.y, PLOT, PLOT)) return p;
    }
    return null;
  }

  // Sidebar hit zones (must match drawSidebar).
  var SIDEBAR = { x: 8, w: 188 };
  var TOOL_Y = 168, TOOL_H = 46;
  var SEED_Y = 348, SEED_H = 62;
  function toolAtPoint(x, y) {
    if (x < SIDEBAR.x || x > SIDEBAR.x + SIDEBAR.w) return null;
    for (var i = 0; i < TOOL_KEYS.length; i++) {
      var by = TOOL_Y + i * (TOOL_H + 8);
      if (hitBox(x, y, SIDEBAR.x, by, SIDEBAR.w, TOOL_H)) return TOOL_KEYS[i];
    }
    return null;
  }
  function seedAtPoint(x, y) {
    if (x < SIDEBAR.x || x > SIDEBAR.x + SIDEBAR.w) return null;
    for (var i = 0; i < CROP_KEYS.length; i++) {
      var by = SEED_Y + i * (SEED_H + 8);
      if (hitBox(x, y, SIDEBAR.x, by, SIDEBAR.w, SEED_H)) return CROP_KEYS[i];
    }
    return null;
  }
  function buyAtPoint(x, y) {
    if (x < SIDEBAR.x || x > SIDEBAR.x + SIDEBAR.w) return null;
    for (var i = 0; i < CROP_KEYS.length; i++) {
      var by = SEED_Y + i * (SEED_H + 8);
      // buy chip: right end of the seed row
      if (hitBox(x, y, SIDEBAR.x + SIDEBAR.w - 52, by + SEED_H - 26, 48, 22)) return CROP_KEYS[i];
    }
    return null;
  }

  function clickPest(x, y) {
    for (var i = 0; i < S.pests.length; i++) {
      var pest = S.pests[i];
      if (Math.hypot(x - pest.x, y - pest.y) < 34) return pest;
    }
    return null;
  }

  function onClick(e) {
    var p = toGame(e);
    audio(); // unlock audio on first gesture
    if (S.screen === 'menu') {
      if (hitBox(p.x, p.y, 490, 560, 300, 72)) { sfx('click'); S.screen = 'playing'; startDay(1); }
      return;
    }
    if (S.screen === 'over') {
      if (hitBox(p.x, p.y, 490, 628, 300, 64)) { sfx('click'); restart(); }
      return;
    }
    if (S.screen === 'dayEnd') return;
    // Mute + pause buttons (top bar, right side).
    if (hitBox(p.x, p.y, 1180, 12, 40, 40)) { S.muted = !S.muted; return; }
    if (hitBox(p.x, p.y, 1130, 12, 40, 40)) { S.screen = 'menu'; return; }
    // Pests first — always clickable.
    var pest = clickPest(p.x, p.y);
    if (pest) { squishPest(pest); return; }
    // Sidebar: tools, seeds, buy chips.
    var buy = buyAtPoint(p.x, p.y);
    if (buy) {
      var def = CROPS[buy];
      if (S.coins >= def.price) { S.coins -= def.price; S.seeds[buy] += 1; sfx('coin'); toast('Bought 1 ' + def.name + ' seed  (-' + def.price + ' coins)'); }
      else toast('Not enough coins for a ' + def.name + ' seed!');
      return;
    }
    var seed = seedAtPoint(p.x, p.y);
    if (seed) { S.seed = seed; S.tool = 'can'; sfx('click'); return; }
    var tool = toolAtPoint(p.x, p.y);
    if (tool) { S.tool = tool; sfx('click'); return; }
    // Garden plots.
    var plot = plotAtPoint(p.x, p.y);
    if (!plot) return;
    if (plot.crop && plot.stage >= CROPS[plot.crop].stages) { harvestAt(plot); return; }
    if (S.tool === 'spray') { toast('No pest here — try the watering can!'); return; }
    if (S.tool === 'glove') {
      if (plot.crop) waterAt(plot); else plantAt(plot);
      return;
    }
    // Watering can (default): water a planted plot, plant on an empty one.
    if (plot.crop) waterAt(plot); else plantAt(plot);
  }

  canvas.addEventListener('click', onClick);
  canvas.addEventListener('mousemove', function (e) {
    var p = toGame(e); mouse.x = p.x; mouse.y = p.y; mouse.inside = true;
  });
  canvas.addEventListener('mouseleave', function () { mouse.inside = false; });
  document.addEventListener('keydown', function (e) {
    if (e.key === '1') { S.seed = 'carrot'; S.tool = 'can'; }
    else if (e.key === '2') { S.seed = 'tomato'; S.tool = 'can'; }
    else if (e.key === '3') { S.seed = 'pumpkin'; S.tool = 'can'; }
    else if (e.key === '4') S.tool = 'can';
    else if (e.key === '5') S.tool = 'glove';
    else if (e.key === '6') S.tool = 'spray';
    else if (e.key === 'm' || e.key === 'M') S.muted = !S.muted;
    else if (e.key === ' ' && S.screen === 'menu') { S.screen = 'playing'; startDay(1); }
    else if ((e.key === 'r' || e.key === 'R') && S.screen === 'over') restart();
    else if (e.key === 'Escape' && S.screen === 'playing') S.screen = 'menu';
  });

  // Fit the 1280x800 canvas into the window, keeping aspect.
  function fit() {
    var s = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = Math.floor(W * s) + 'px';
    canvas.style.height = Math.floor(H * s) + 'px';
  }
  window.addEventListener('resize', fit);
  fit();

  // ------------------------------------------------------------- drawing
  function drawBackground() {
    // Sky.
    var sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#8fd8ff');
    sky.addColorStop(0.55, '#cdeffb');
    sky.addColorStop(1, '#fff3c4');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    // Sun, sliding with the day's progress.
    var prog = S.screen === 'playing' ? 1 - S.timeLeft / DAY_SECONDS : 0.5;
    var sx = lerp(150, 1130, prog), sy = 150 - Math.sin(prog * Math.PI) * 70;
    ctx.fillStyle = '#ffd93d';
    circle(sx, sy, 44); ctx.fill();
    ctx.fillStyle = '#fff0a0';
    circle(sx, sy, 34); ctx.fill();
    ctx.strokeStyle = 'rgba(255,217,61,0.5)'; ctx.lineWidth = 5;
    for (var i = 0; i < 8; i++) {
      var a = (i / 8) * Math.PI * 2 + S.t * 0.1;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(a) * 52, sy + Math.sin(a) * 52);
      ctx.lineTo(sx + Math.cos(a) * 66, sy + Math.sin(a) * 66);
      ctx.stroke();
    }
    // Clouds.
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    S.clouds.forEach(function (c) {
      ellipse(c.x, c.y, 46 * c.s, 20 * c.s); ctx.fill();
      ellipse(c.x - 26 * c.s, c.y + 6 * c.s, 30 * c.s, 15 * c.s); ctx.fill();
      ellipse(c.x + 28 * c.s, c.y + 6 * c.s, 32 * c.s, 16 * c.s); ctx.fill();
    });
    // Rolling hills + grass.
    ctx.fillStyle = '#8ed081';
    ctx.beginPath(); ctx.moveTo(0, 640);
    ctx.quadraticCurveTo(320, 560, 640, 620);
    ctx.quadraticCurveTo(960, 680, 1280, 600);
    ctx.lineTo(1280, 800); ctx.lineTo(0, 800); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#7cc46f';
    ctx.beginPath(); ctx.moveTo(0, 700);
    ctx.quadraticCurveTo(400, 640, 800, 700);
    ctx.quadraticCurveTo(1080, 740, 1280, 690);
    ctx.lineTo(1280, 800); ctx.lineTo(0, 800); ctx.closePath(); ctx.fill();
    // Butterflies.
    S.butterflies.forEach(function (b) {
      var flap = Math.sin(b.ph * 6) * 0.5;
      ctx.fillStyle = b.hue;
      ellipse(b.x - 6, b.y + flap * 4, 7, 5); ctx.fill();
      ellipse(b.x + 6, b.y - flap * 4, 7, 5); ctx.fill();
      ctx.fillStyle = '#5b4a68';
      circle(b.x, b.y, 2.5); ctx.fill();
    });
  }

  function drawPlot(p) {
    // Soil bed.
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    rr(p.x + 4, p.y + 6, PLOT, PLOT, 22); ctx.fill();
    var soil = ctx.createLinearGradient(p.x, p.y, p.x, p.y + PLOT);
    soil.addColorStop(0, '#a9713f'); soil.addColorStop(1, '#7d4f27');
    ctx.fillStyle = soil;
    rr(p.x, p.y, PLOT, PLOT, 22); ctx.fill();
    // Furrows.
    ctx.strokeStyle = 'rgba(0,0,0,0.16)'; ctx.lineWidth = 5;
    for (var i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(p.x + 12, p.y + i * (PLOT / 4));
      ctx.lineTo(p.x + PLOT - 12, p.y + i * (PLOT / 4));
      ctx.stroke();
    }
    // Water level: darker, glistening soil + puddle sheen.
    if (p.water > 0) {
      ctx.fillStyle = 'rgba(60,120,220,' + (0.10 + 0.16 * (p.water / 100)) + ')';
      rr(p.x + 6, p.y + 6, PLOT - 12, PLOT - 12, 18); ctx.fill();
    }
    // Water bar at the plot's foot.
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    rr(p.x + 14, p.y + PLOT - 18, PLOT - 28, 9, 4); ctx.fill();
    ctx.fillStyle = '#4db2ff';
    if (p.water > 0) { rr(p.x + 14, p.y + PLOT - 18, (PLOT - 28) * (p.water / 100), 9, 4); ctx.fill(); }
  }

  function drawCrop(p) {
    if (!p.crop) return;
    var def = CROPS[p.crop];
    var cx = p.x + PLOT / 2, base = p.y + PLOT - 26;
    var sway = Math.sin(p.wobble * 2 + p.col) * 2;
    var mature = p.stage >= def.stages;
    var scale = 0.45 + 0.55 * (p.stage / def.stages);
    if (p.wilted) {
      // Drooping brown plant.
      ctx.strokeStyle = '#8a6d3b'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(cx, base);
      ctx.quadraticCurveTo(cx - 14 + sway, base - 26, cx - 22, base - 12); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, base);
      ctx.quadraticCurveTo(cx + 12 + sway, base - 22, cx + 20, base - 8); ctx.stroke();
      ctx.fillStyle = '#c9a227';
      ctx.font = 'bold 15px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('wilted!', cx, p.y + 26);
      return;
    }
    ctx.save();
    ctx.translate(cx + sway, base);
    ctx.scale(scale, scale);
    if (p.crop === 'carrot') {
      // Leaves.
      ctx.strokeStyle = def.leaf; ctx.lineWidth = 6; ctx.lineCap = 'round';
      for (var i = -1; i <= 1; i++) {
        ctx.beginPath(); ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(i * 14, -34 - p.stage * 8, i * 22, -52 - p.stage * 10);
        ctx.stroke();
      }
      // Root poking out once grown.
      if (p.stage >= 1) {
        ctx.fillStyle = def.body;
        ctx.beginPath(); ctx.moveTo(-13, 2); ctx.lineTo(13, 2); ctx.lineTo(0, 30 + p.stage * 4); ctx.closePath(); ctx.fill();
        ctx.fillStyle = def.deep;
        ctx.beginPath(); ctx.moveTo(-6, 8); ctx.lineTo(6, 8); ctx.lineTo(0, 26 + p.stage * 4); ctx.closePath(); ctx.fill();
      }
    } else if (p.crop === 'tomato') {
      // Bushy plant + red fruits as it matures.
      ctx.strokeStyle = def.leaf; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -30 - p.stage * 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -14); ctx.quadraticCurveTo(-20, -30, -28, -44 - p.stage * 6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -14); ctx.quadraticCurveTo(20, -30, 28, -44 - p.stage * 6); ctx.stroke();
      var fruits = Math.min(p.stage, 3);
      for (var f = 0; f < fruits; f++) {
        var fx = [-20, 20, 0][f], fy = [-34 - p.stage * 6, -34 - p.stage * 6, -52 - p.stage * 8][f];
        ctx.fillStyle = p.stage >= def.stages ? def.body : '#7ec850';
        circle(fx, fy, 10 + (mature ? 3 : 0)); ctx.fill();
        ctx.fillStyle = def.deep;
        circle(fx - 3, fy - 3, 3); ctx.fill();
      }
    } else { // pumpkin
      // Vine + big round pumpkin.
      ctx.strokeStyle = def.leaf; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-24, -18, -34, -34 - p.stage * 6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(24, -18, 34, -34 - p.stage * 6); ctx.stroke();
      if (p.stage >= 2) {
        var pr = 12 + p.stage * 5;
        ctx.fillStyle = def.body;
        ellipse(0, -8, pr, pr * 0.85); ctx.fill();
        ctx.strokeStyle = def.deep; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-pr * 0.4, -8 - pr * 0.7); ctx.quadraticCurveTo(-pr * 0.5, -8, -pr * 0.4, -8 + pr * 0.7); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(pr * 0.4, -8 - pr * 0.7); ctx.quadraticCurveTo(pr * 0.5, -8, pr * 0.4, -8 + pr * 0.7); ctx.stroke();
        ctx.strokeStyle = '#4e7d32'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(0, -8 - pr * 0.8); ctx.quadraticCurveTo(4, -8 - pr - 8, 12, -8 - pr - 6); ctx.stroke();
      }
    }
    ctx.restore();
    // Seed marker for a fresh planting.
    if (p.stage === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = 'bold 13px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('seed', cx, p.y + 24);
    }
    // Golden glow + sparkles when ripe.
    if (mature) {
      var pulse = 0.5 + 0.5 * Math.sin(S.t * 4 + p.col * 2 + p.row);
      ctx.fillStyle = 'rgba(255,214,64,' + (0.25 + 0.25 * pulse) + ')';
      ellipse(cx, base - 30, 46, 40); ctx.fill();
      ctx.fillStyle = '#7a5b00';
      ctx.font = 'bold 15px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('READY!', cx, p.y + 24);
    }
    // Growth-stage pips.
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (var s = 0; s < def.stages; s++) {
      circle(p.x + 20 + s * 12, p.y + PLOT - 34, 4); ctx.fill();
    }
    ctx.fillStyle = '#ffe066';
    for (var s2 = 0; s2 < p.stage; s2++) {
      circle(p.x + 20 + s2 * 12, p.y + PLOT - 34, 4); ctx.fill();
    }
  }

  function drawPest(pest) {
    var bob = Math.sin(pest.wob) * 3;
    var x = pest.x, y = pest.y + bob - 18;
    if (pest.kind === 'snail') {
      ctx.fillStyle = '#8d6e63';
      ellipse(x, y + 8, 20, 10); ctx.fill();               // body
      ctx.fillStyle = '#ff8a65';
      circle(x - 2, y, 13); ctx.fill();                    // shell
      ctx.strokeStyle = '#ff8a65'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x - 2, y, 7, 0.5, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#5d4037';
      circle(x + 14, y - 2, 3); ctx.fill();                // head
      ctx.strokeStyle = '#5d4037'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + 14, y - 4); ctx.lineTo(x + 16, y - 12); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 14, y - 4); ctx.lineTo(x + 11, y - 12); ctx.stroke();
    } else {
      ctx.fillStyle = '#7cb342';                           // aphid
      ellipse(x, y, 12, 9); ctx.fill();
      ctx.fillStyle = '#558b2f';
      circle(x + 9, y - 2, 5); ctx.fill();
      ctx.strokeStyle = '#33691e'; ctx.lineWidth = 2;
      for (var l = 0; l < 3; l++) {
        ctx.beginPath(); ctx.moveTo(x - 6 + l * 6, y + 6); ctx.lineTo(x - 8 + l * 6, y + 14); ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      circle(x + 11, y - 4, 2); ctx.fill();
    }
    // Hunger countdown ring.
    ctx.strokeStyle = 'rgba(255,60,60,0.85)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y - 26, 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (pest.eatT / 12)); ctx.stroke();
  }

  function drawDroplets() {
    ctx.fillStyle = 'rgba(120,190,255,0.9)';
    S.droplets.forEach(function (d) {
      ellipse(d.x, d.y, 3, 5); ctx.fill();
    });
  }
  function drawSparkles() {
    S.sparkles.forEach(function (s) {
      ctx.globalAlpha = 1 - s.t / s.life;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - s.r * 1.6); ctx.quadraticCurveTo(s.x, s.y, s.x + s.r * 1.6, s.y);
      ctx.quadraticCurveTo(s.x, s.y, s.x, s.y + s.r * 1.6); ctx.quadraticCurveTo(s.x, s.y, s.x - s.r * 1.6, s.y);
      ctx.quadraticCurveTo(s.x, s.y, s.x, s.y - s.r * 1.6); ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  // Tool icons drawn at the cursor and in the sidebar.
  function drawToolIcon(tool, x, y, s) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (tool === 'can') {
      ctx.fillStyle = '#4db2ff';
      rr(-14, -8, 30, 20, 6); ctx.fill();                  // body
      ctx.strokeStyle = '#2f7fc9'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(16, -2); ctx.lineTo(28, -12); ctx.stroke(); // spout
      ctx.fillStyle = '#7cc8ff';
      circle(29, -13, 4); ctx.fill();
      ctx.strokeStyle = '#2f7fc9'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(-16, 2, 8, Math.PI / 2, Math.PI * 1.5); ctx.stroke(); // handle
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      rr(-9, -3, 20, 4, 2); ctx.fill();
    } else if (tool === 'glove') {
      ctx.fillStyle = '#ffb74d';
      rr(-12, -14, 24, 26, 8); ctx.fill();                 // palm
      ctx.fillStyle = '#ff9e1b';
      for (var f = -1; f <= 1; f++) { rr(f * 8 - 3, -24, 6, 14, 3); ctx.fill(); } // fingers
      rr(-16, -2, 6, 14, 3); ctx.fill();                   // thumb
      ctx.fillStyle = '#e07b00';
      rr(-12, 10, 24, 5, 2); ctx.fill();                   // cuff
    } else {
      ctx.fillStyle = '#b983ff';                           // spray bottle
      rr(-9, -12, 18, 26, 5); ctx.fill();
      ctx.fillStyle = '#8e5bd6';
      rr(-6, -22, 12, 12, 3); ctx.fill();
      ctx.fillStyle = '#e9dcff';
      rr(-4, -4, 8, 12, 2); ctx.fill();
      ctx.strokeStyle = '#8e5bd6'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(6, -18); ctx.lineTo(16, -24); ctx.stroke();
    }
    ctx.restore();
  }
  function drawCropIcon(crop, x, y, s) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    if (crop === 'carrot') {
      ctx.strokeStyle = '#3fae5a'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(-6, -16); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(6, -16); ctx.stroke();
      ctx.fillStyle = '#ff8c2f';
      ctx.beginPath(); ctx.moveTo(-7, -4); ctx.lineTo(7, -4); ctx.lineTo(0, 14); ctx.closePath(); ctx.fill();
    } else if (crop === 'tomato') {
      ctx.strokeStyle = '#2f9e4f'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(0, 12); ctx.lineTo(0, -8); ctx.stroke();
      ctx.fillStyle = '#e5383b';
      circle(-5, -4, 7); ctx.fill(); circle(6, 0, 7); ctx.fill();
    } else {
      ctx.fillStyle = '#ff9e1b';
      ellipse(0, 2, 11, 9); ctx.fill();
      ctx.strokeStyle = '#e07b00'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-4, -6); ctx.quadraticCurveTo(-5, 2, -4, 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(4, -6); ctx.quadraticCurveTo(5, 2, 4, 10); ctx.stroke();
    }
    ctx.restore();
  }

  // ----------------------------------------------------------------- HUD
  function drawTopBar() {
    ctx.fillStyle = 'rgba(255,251,235,0.94)';
    rr(0, 0, W, 64, 0); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(0, 62, W, 2);

    // Title.
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 26px "Trebuchet MS", sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('🌱 Sprout Keeper', 16, 42);

    // Coins (score).
    ctx.fillStyle = '#fff8e1';
    rr(248, 10, 148, 44, 22); ctx.fill();
    ctx.strokeStyle = '#f0c040'; ctx.lineWidth = 2; rr(248, 10, 148, 44, 22); ctx.stroke();
    ctx.fillStyle = '#ffd93d';
    circle(272, 32, 13); ctx.fill();
    ctx.fillStyle = '#c98a00';
    ctx.font = 'bold 15px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('$', 272, 37);
    ctx.fillStyle = '#5d4037';
    ctx.font = 'bold 22px "Trebuchet MS", sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(String(S.coins), 294, 40);
    ctx.fillStyle = '#8d6e63';
    ctx.font = 'bold 12px "Trebuchet MS", sans-serif';
    ctx.fillText('COINS', 294, 52);

    // Season calendar: SPRING + day boxes (the round number).
    var calX = 470, calW = 320;
    ctx.fillStyle = '#e8f5e9';
    rr(calX, 10, calW, 44, 12); ctx.fill();
    ctx.strokeStyle = '#81c784'; ctx.lineWidth = 2; rr(calX, 10, calW, 44, 12); ctx.stroke();
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('SPRING', calX + 12, 38);
    for (var d = 1; d <= DAYS_IN_SEASON; d++) {
      var bx = calX + 82 + (d - 1) * 44;
      var done = d < S.day || (S.screen === 'over' && S.overReason === 'season');
      var now = d === S.day && S.screen !== 'over';
      ctx.fillStyle = done ? '#66bb6a' : now ? '#ffd93d' : '#ffffff';
      rr(bx, 17, 36, 30, 8); ctx.fill();
      ctx.strokeStyle = done ? '#43a047' : '#a5d6a7'; ctx.lineWidth = 2;
      rr(bx, 17, 36, 30, 8); ctx.stroke();
      ctx.fillStyle = done ? '#ffffff' : '#2e7d32';
      ctx.font = 'bold 16px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(String(d), bx + 18, 38);
    }

    // Day clock: sun arc showing time left in the day.
    ctx.fillStyle = '#fff3e0';
    rr(816, 10, 150, 44, 12); ctx.fill();
    ctx.strokeStyle = '#ffcc80'; ctx.lineWidth = 2; rr(816, 10, 150, 44, 12); ctx.stroke();
    ctx.fillStyle = '#ef6c00';
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('DAY ' + S.day + '/' + DAYS_IN_SEASON, 828, 29);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    rr(828, 36, 126, 8, 4); ctx.fill();
    ctx.fillStyle = '#ffb300';
    rr(828, 36, 126 * clamp(S.timeLeft / DAY_SECONDS, 0, 1), 8, 4); ctx.fill();
    ctx.fillStyle = '#5d4037';
    ctx.font = 'bold 12px "Trebuchet MS", sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(Math.ceil(S.timeLeft) + 's', 958, 29);

    // Hearts (lives) — top-right corner.
    for (var h = 0; h < 3; h++) {
      var hx = 1002 + h * 40, hy = 32;
      ctx.fillStyle = h < S.hearts ? '#ff5b7f' : 'rgba(0,0,0,0.15)';
      ctx.beginPath();
      ctx.moveTo(hx, hy + 10);
      ctx.bezierCurveTo(hx - 14, hy - 2, hx - 9, hy - 14, hx, hy - 5);
      ctx.bezierCurveTo(hx + 9, hy - 14, hx + 14, hy - 2, hx, hy + 10);
      ctx.fill();
    }
    // Pause + mute buttons.
    ctx.fillStyle = '#e8f5e9';
    rr(1130, 12, 40, 40, 10); ctx.fill();
    rr(1180, 12, 40, 40, 10); ctx.fill();
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 16px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('II', 1150, 39);
    ctx.fillText(S.muted ? '✕' : '♪', 1200, 39);
  }

  function drawSidebar() {
    ctx.fillStyle = 'rgba(255,251,235,0.94)';
    rr(0, 64, 204, H - 64, 0); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(202, 64, 2, H - 64);
    ctx.textAlign = 'left';

    // Tools.
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
    ctx.fillText('TOOLS  (keys 4-6)', 14, 92);
    for (var i = 0; i < TOOL_KEYS.length; i++) {
      var tk = TOOL_KEYS[i], by = TOOL_Y + i * (TOOL_H + 8);
      var sel = S.tool === tk;
      ctx.fillStyle = sel ? '#c8e6c9' : '#ffffff';
      rr(SIDEBAR.x, by, SIDEBAR.w, TOOL_H, 10); ctx.fill();
      ctx.strokeStyle = sel ? '#43a047' : '#c8e6c9'; ctx.lineWidth = sel ? 3 : 2;
      rr(SIDEBAR.x, by, SIDEBAR.w, TOOL_H, 10); ctx.stroke();
      drawToolIcon(tk, SIDEBAR.x + 28, by + TOOL_H / 2, 0.85);
      ctx.fillStyle = '#33691e';
      ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
      ctx.fillText(TOOLS[tk].name, SIDEBAR.x + 54, by + 20);
      ctx.fillStyle = '#8d6e63';
      ctx.font = '11px "Trebuchet MS", sans-serif';
      ctx.fillText('key ' + TOOLS[tk].key, SIDEBAR.x + 54, by + 36);
    }

    // Seeds.
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
    ctx.fillText('SEEDS  (keys 1-3)', 14, 338);
    for (var j = 0; j < CROP_KEYS.length; j++) {
      var ck = CROP_KEYS[j], def = CROPS[ck];
      var sy = SEED_Y + j * (SEED_H + 8);
      var selS = S.seed === ck;
      ctx.fillStyle = selS ? '#fff8e1' : '#ffffff';
      rr(SIDEBAR.x, sy, SIDEBAR.w, SEED_H, 10); ctx.fill();
      ctx.strokeStyle = selS ? '#f0c040' : '#ffe082'; ctx.lineWidth = selS ? 3 : 2;
      rr(SIDEBAR.x, sy, SIDEBAR.w, SEED_H, 10); ctx.stroke();
      drawCropIcon(ck, SIDEBAR.x + 26, sy + 26, 1.05);
      ctx.fillStyle = '#5d4037';
      ctx.font = 'bold 14px "Trebuchet MS", sans-serif';
      ctx.fillText(def.name, SIDEBAR.x + 48, sy + 22);
      ctx.fillStyle = '#8d6e63';
      ctx.font = '12px "Trebuchet MS", sans-serif';
      ctx.fillText('x' + S.seeds[ck] + ' seeds  •  $' + def.value + ' each', SIDEBAR.x + 48, sy + 40);
      // Buy chip.
      ctx.fillStyle = '#ffd93d';
      rr(SIDEBAR.x + SIDEBAR.w - 52, sy + SEED_H - 26, 48, 22, 11); ctx.fill();
      ctx.fillStyle = '#5d4037';
      ctx.font = 'bold 11px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('BUY $' + def.price, SIDEBAR.x + SIDEBAR.w - 28, sy + SEED_H - 11);
      ctx.textAlign = 'left';
    }

    // Harvest inventory.
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
    ctx.fillText('HARVEST', 14, 580);
    var hy = 592;
    CROP_KEYS.forEach(function (k) {
      ctx.fillStyle = '#ffffff';
      rr(SIDEBAR.x, hy, SIDEBAR.w, 30, 8); ctx.fill();
      drawCropIcon(k, SIDEBAR.x + 22, hy + 15, 0.8);
      ctx.fillStyle = '#5d4037';
      ctx.font = 'bold 14px "Trebuchet MS", sans-serif';
      ctx.fillText(CROPS[k].plural + ':  ' + S.harvest[k], SIDEBAR.x + 42, hy + 20);
      hy += 38;
    });
    ctx.fillStyle = '#8d6e63';
    ctx.font = '12px "Trebuchet MS", sans-serif';
    ctx.fillText('Pests shooed: ' + S.squished, 14, hy + 12);
    ctx.fillText('Planted: ' + S.planted, 14, hy + 30);

    // Current tool hint.
    ctx.fillStyle = '#efebe0';
    rr(SIDEBAR.x, 742, SIDEBAR.w, 44, 10); ctx.fill();
    ctx.fillStyle = '#5d4037';
    ctx.font = 'bold 12px "Trebuchet MS", sans-serif';
    ctx.fillText(TOOLS[S.tool].name + ' in hand', 16, 760);
    ctx.fillStyle = '#8d6e63';
    ctx.font = '11px "Trebuchet MS", sans-serif';
    ctx.fillText(TOOLS[S.tool].hint, 16, 777);
  }

  function drawToast() {
    if (S.toastT <= 0 || !S.toast) return;
    ctx.globalAlpha = clamp(S.toastT, 0, 1);
    ctx.font = 'bold 17px "Trebuchet MS", sans-serif';
    var w = ctx.measureText(S.toast).width + 34;
    ctx.fillStyle = 'rgba(46,125,50,0.92)';
    rr((W - w) / 2, 764, w, 30, 15); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
    ctx.fillText(S.toast, W / 2, 785);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  function drawCursor() {
    if (!mouse.inside || S.screen !== 'playing') return;
    // Watering can in hand: the tool follows the mouse.
    drawToolIcon(S.tool, mouse.x, mouse.y - 8, 1.0);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ellipse(mouse.x, mouse.y + 16, 10, 4); ctx.fill();
  }

  function drawMenu() {
    // Dim the garden behind the panel.
    ctx.fillStyle = 'rgba(20,60,30,0.45)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,251,235,0.97)';
    rr(300, 92, 680, 616, 24); ctx.fill();
    ctx.strokeStyle = '#81c784'; ctx.lineWidth = 3;
    rr(300, 92, 680, 616, 24); ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 58px "Trebuchet MS", sans-serif';
    ctx.fillText('🌱 Sprout Keeper', 640, 178);
    ctx.fillStyle = '#7cb342';
    ctx.font = 'bold 21px "Trebuchet MS", sans-serif';
    ctx.fillText('A cozy garden arcade — plant, water, harvest!', 640, 214);

    // Mini garden preview strip.
    for (var i = 0; i < 5; i++) {
      var px = 400 + i * 96;
      ctx.fillStyle = '#a9713f';
      rr(px, 252, 80, 64, 12); ctx.fill();
      ctx.fillStyle = '#7d4f27';
      rr(px + 6, 258, 68, 52, 9); ctx.fill();
    }
    // Preview sprouts of each stage.
    ctx.strokeStyle = '#3fae5a'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(440, 310); ctx.lineTo(440, 282); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(536, 310); ctx.quadraticCurveTo(528, 278, 520, 264); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(536, 310); ctx.quadraticCurveTo(544, 278, 552, 264); ctx.stroke();
    ctx.fillStyle = '#ff8c2f';
    ctx.beginPath(); ctx.moveTo(624, 306); ctx.lineTo(640, 306); ctx.lineTo(632, 326); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e5383b';
    circle(724, 282, 12); ctx.fill(); circle(740, 292, 10); ctx.fill();
    ctx.fillStyle = '#ff9e1b';
    ellipse(824, 292, 20, 16); ctx.fill();

    ctx.fillStyle = '#5d4037';
    ctx.font = 'bold 19px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'left';
    var lines = [
      ['1.', 'Pick a seed, click a bed to plant it.'],
      ['2.', 'Keep it watered — thirsty crops wilt!'],
      ['3.', 'Harvest when it turns golden for coins.'],
      ['4.', 'Shoo aphids and snails before they feast.'],
      ['5.', 'Survive all 5 spring days with 3 hearts.'],
    ];
    lines.forEach(function (ln, i) {
      ctx.fillText(ln[0] + '  ' + ln[1], 380, 372 + i * 32);
    });
    ctx.fillStyle = '#8d6e63';
    ctx.font = '15px "Trebuchet MS", sans-serif';
    ctx.fillText('Mouse first — keys 1-3 seeds, 4-6 tools, M mute, Esc menu.', 380, 548);

    // Start button.
    var pulse = 1 + 0.03 * Math.sin(S.t * 4);
    ctx.save(); ctx.translate(640, 596); ctx.scale(pulse, pulse);
    ctx.fillStyle = '#66bb6a';
    rr(-150, -36, 300, 72, 36); ctx.fill();
    ctx.strokeStyle = '#43a047'; ctx.lineWidth = 3;
    rr(-150, -36, 300, 72, 36); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('▶  Start Planting', 0, 10);
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7cb342';
    ctx.font = '13px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('or press Space', 640, 664);
    ctx.textAlign = 'left';
  }

  function drawDayEnd() {
    ctx.fillStyle = 'rgba(20,60,30,0.5)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,251,235,0.97)';
    rr(390, 260, 500, 240, 20); ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 40px "Trebuchet MS", sans-serif';
    ctx.fillText('Day ' + S.day + ' done!', 640, 330);
    ctx.fillStyle = '#5d4037';
    ctx.font = 'bold 20px "Trebuchet MS", sans-serif';
    ctx.fillText('Harvested ' + S.dayStats.harvested + ' crops  •  +' + S.dayStats.earned + ' coins', 640, 380);
    ctx.fillStyle = '#8d6e63';
    ctx.font = '17px "Trebuchet MS", sans-serif';
    ctx.fillText('Fresh seeds arrive tomorrow morning…', 640, 420);
    ctx.fillText('Next: Day ' + (S.day + 1) + ' of ' + DAYS_IN_SEASON, 640, 452);
    ctx.textAlign = 'left';
  }

  function drawGameOver() {
    ctx.fillStyle = 'rgba(20,60,30,0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,251,235,0.97)';
    rr(330, 92, 620, 624, 24); ctx.fill();
    ctx.strokeStyle = '#ffb300'; ctx.lineWidth = 3;
    rr(330, 92, 620, 624, 24); ctx.stroke();
    ctx.textAlign = 'center';
    var title = S.overReason === 'season' ? '🌻 Season Complete!' : '🥀 Garden Wilted…';
    ctx.fillStyle = '#2e7d32';
    ctx.font = 'bold 46px "Trebuchet MS", sans-serif';
    ctx.fillText(title, 640, 172);
    ctx.fillStyle = '#8d6e63';
    ctx.font = '18px "Trebuchet MS", sans-serif';
    ctx.fillText(S.overReason === 'season'
      ? 'Five spring days of honest growing. Well kept!'
      : 'The garden ran out of hearts. Next spring will be kinder!', 640, 206);

    ctx.fillStyle = '#fff8e1';
    rr(430, 232, 420, 110, 16); ctx.fill();
    ctx.strokeStyle = '#f0c040'; ctx.lineWidth = 2;
    rr(430, 232, 420, 110, 16); ctx.stroke();
    ctx.fillStyle = '#8d6e63';
    ctx.font = 'bold 16px "Trebuchet MS", sans-serif';
    ctx.fillText('FINAL SCORE', 640, 262);
    ctx.fillStyle = '#ef6c00';
    ctx.font = 'bold 56px "Trebuchet MS", sans-serif';
    ctx.fillText(String(S.coins) + ' coins', 640, 322);

    var total = S.harvest.carrot + S.harvest.tomato + S.harvest.pumpkin;
    ctx.fillStyle = '#5d4037';
    ctx.font = 'bold 19px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('🥕 Carrots harvested:  ' + S.harvest.carrot, 420, 392);
    ctx.fillText('🍅 Tomatoes harvested:  ' + S.harvest.tomato, 420, 428);
    ctx.fillText('🎃 Pumpkins harvested:  ' + S.harvest.pumpkin, 420, 464);
    ctx.fillText('🐌 Pests shooed:  ' + S.squished, 420, 500);
    ctx.fillText('🌱 Seeds planted:  ' + S.planted + '   •   💔 Crops lost:  ' + S.lost, 420, 536);
    ctx.fillText('🌼 Total harvest:  ' + total + ' crops in ' + S.day + ' day' + (S.day === 1 ? '' : 's'), 420, 572);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#66bb6a';
    rr(490, 628, 300, 64, 32); ctx.fill();
    ctx.strokeStyle = '#43a047'; ctx.lineWidth = 3;
    rr(490, 628, 300, 64, 32); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px "Trebuchet MS", sans-serif';
    ctx.fillText('↻  Plant Again', 640, 670);
    ctx.fillStyle = '#7cb342';
    ctx.font = '13px "Trebuchet MS", sans-serif';
    ctx.fillText('or press R', 640, 708);
    ctx.textAlign = 'left';
  }

  function drawCenterMessage() {
    if (S.messageT <= 0 || !S.message) return;
    ctx.globalAlpha = clamp(S.messageT, 0, 1);
    ctx.font = 'bold 44px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.fillText(S.message, W / 2 + 3, 403);
    ctx.fillStyle = '#2e7d32';
    ctx.fillText(S.message, W / 2, 400);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- loop
  function render() {
    ctx.clearRect(0, 0, W, H);
    drawBackground();
    if (S.screen === 'menu') {
      // A living garden behind the menu panel.
      S.plots.forEach(function (p) { drawPlot(p); });
      drawMenu();
      return;
    }
    S.plots.forEach(function (p) { drawPlot(p); });
    S.plots.forEach(function (p) { drawCrop(p); });
    S.pests.forEach(drawPest);
    drawDroplets();
    drawSparkles();
    drawSidebar();
    drawTopBar();
    drawToast();
    drawCenterMessage();
    if (S.screen === 'dayEnd') drawDayEnd();
    if (S.screen === 'over') drawGameOver();
    drawCursor();
  }

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!DEMO) update(dt);
    render();
    requestAnimationFrame(frame);
  }

  applyDemo();
  if (DEMO) { S.t = 1.2; render(); } // one frozen frame for the screenshot
  else requestAnimationFrame(frame);
})();
