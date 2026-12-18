/* ---------- Lenis Smooth Scroll ---------- */
const lenis = new Lenis({
  duration: 1.2,
  easing: (t) => Math.min(1, 1 - Math.pow(1 - t, 3)),
  smooth: true,
});
gsap.registerPlugin(ScrollTrigger);
lenis.on('scroll', ScrollTrigger.update);
gsap.ticker.add((time) => lenis.raf(time * 1000));
gsap.ticker.lagSmoothing(0);

/* ---------- Custom Cursor & Magnetic Buttons ---------- */
const cursor = document.querySelector('.cursor');
const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

window.addEventListener('mousemove', (e) => {
  gsap.to(cursor, { x: e.clientX, y: e.clientY, duration: 0.14, ease: 'power2.out' });
});

document.querySelectorAll('a, button, select, input, .version-card').forEach((el) => {
  el.addEventListener('mouseenter', () => cursor.classList.add('cursor--hover'));
  el.addEventListener('mouseleave', () => cursor.classList.remove('cursor--hover'));
});

document.querySelectorAll('.btn').forEach((btn) => {
  btn.addEventListener('mousemove', (e) => {
    const rect = btn.getBoundingClientRect();
    gsap.to(btn, {
      x: (e.clientX - rect.left - rect.width / 2) * 0.35,
      y: (e.clientY - rect.top - rect.height / 2) * 0.35,
      duration: 0.35,
      ease: 'power2.out',
    });
  });
  btn.addEventListener('mouseleave', () => {
    gsap.to(btn, { x: 0, y: 0, duration: 0.35, ease: 'power2.out' });
  });
});

/* ---------- Jagged Paper Seam Polygon Builder ---------- */
function buildJaggedSeam() {
  const seamPoints = [];
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const y = (i / steps) * 100;
    const base = 51.5 - (i / steps) * 3.2; // slight natural diagonal rip
    const jag = i === 0 || i === steps ? 0 : (i % 2 === 0 ? 1.85 : -1.75) * (0.65 + ((i * 7) % 5) * 0.12);
    seamPoints.push([Number((base + jag).toFixed(2)), Number(y.toFixed(2))]);
  }

  const seamStr = seamPoints.map(([x, y]) => `${x}% ${y}%`).join(', ');

  const leftPoly = `polygon(0% 0%, ${seamStr}, 0% 100%)`;
  const rightPoly = `polygon(${seamStr}, 100% 100%, 100% 0%)`;

  const tearLayer = document.getElementById('tear-layer');
  tearLayer.style.setProperty('--clip-left', leftPoly);
  tearLayer.style.setProperty('--clip-right', rightPoly);

  const svgPts = seamPoints.map(([x, y]) => `${x},${y}`).join(' ');
  document.getElementById('tear-seam-line').setAttribute('points', svgPts);
  document.getElementById('tear-seam-glow').setAttribute('points', svgPts);
}
buildJaggedSeam();

/* ---------- Starfield Warp + Impact Sparks Canvas ---------- */
const canvas = document.getElementById('space-canvas');
const ctx = canvas.getContext('2d');
const warpCoord = document.getElementById('warp-coord');
let vw = window.innerWidth;
let vh = window.innerHeight;
let cx = vw / 2;
let cy = vh / 2;
const stars = [];
const sparks = [];
const warpState = { speed: prefersReduced ? 1.2 : 30 };
let starRaf = null;

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  vw = window.innerWidth;
  vh = window.innerHeight;
  cx = vw / 2;
  cy = vh / 2;
  canvas.width = vw * dpr;
  canvas.height = vh * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function createStar(randomZ = true) {
  const z = randomZ ? Math.random() * vw : vw;
  return {
    x: (Math.random() - 0.5) * vw * 1.8,
    y: (Math.random() - 0.5) * vh * 1.8,
    z,
    pz: z,
    accent: Math.random() < 0.14,
  };
}

function initStars() {
  stars.length = 0;
  for (let i = 0; i < 240; i++) stars.push(createStar(true));
}

function emitImpactSparks(el) {
  if (prefersReduced) return;
  const rect = el.getBoundingClientRect();
  const baseY = rect.bottom;
  const centerX = rect.left + rect.width / 2;
  for (let i = 0; i < 11; i++) {
    const dir = i % 2 === 0 ? -1 : 1;
    sparks.push({
      x: centerX + (Math.random() - 0.5) * rect.width * 0.7,
      y: baseY,
      vx: dir * (Math.random() * 4.2 + 1.4),
      vy: -(Math.random() * 2.4 + 0.4),
      life: 1,
      size: Math.random() * 2 + 1,
      accent: Math.random() < 0.55,
    });
  }
}

let frameTick = 0;
function renderSpace() {
  const curtain = document.getElementById('intro-curtain');
  if (curtain.classList.contains('done')) {
    starRaf = null;
    return;
  }

  ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
  ctx.fillRect(0, 0, vw, vh);

  const speed = warpState.speed;
  const focal = vw * 0.65;

  for (const s of stars) {
    s.pz = s.z;
    s.z -= speed;
    if (s.z <= 2) { Object.assign(s, createStar(false)); s.pz = s.z; continue; }

    const sx = cx + (s.x / s.z) * focal;
    const sy = cy + (s.y / s.z) * focal;
    const px = cx + (s.x / s.pz) * focal;
    const py = cy + (s.y / s.pz) * focal;

    if (sx < -40 || sx > vw + 40 || sy < -40 || sy > vh + 40) {
      Object.assign(s, createStar(false));
      s.pz = s.z;
      continue;
    }

    const depth = Math.max(0.15, 1 - s.z / vw);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(sx, sy);
    ctx.lineWidth = depth * 1.9;
    ctx.strokeStyle = s.accent
      ? `rgba(204, 255, 0, ${Math.min(0.9, depth * 0.95)})`
      : `rgba(236, 235, 228, ${Math.min(0.85, depth * 0.9)})`;
    ctx.stroke();
  }

  for (let i = sparks.length - 1; i >= 0; i--) {
    const sp = sparks[i];
    sp.x += sp.vx;
    sp.y += sp.vy;
    sp.vy += 0.16;
    sp.life -= 0.042;
    if (sp.life <= 0) { sparks.splice(i, 1); continue; }
    ctx.fillStyle = sp.accent ? `rgba(204, 255, 0, ${sp.life})` : `rgba(236, 235, 228, ${sp.life})`;
    ctx.fillRect(sp.x, sp.y, sp.size, sp.size);
  }

  frameTick += 1;
  if (frameTick % 4 === 0) warpCoord.textContent = `WARP ${speed.toFixed(1)}X`;
  if (!prefersReduced) starRaf = requestAnimationFrame(renderSpace);
}

/* ---------- Intro Drop + Fast RAG Expand/Compress + Paper Tear ---------- */
const introCurtain = document.getElementById('intro-curtain');
const openingStage = document.getElementById('opening-stage');
const stageRig = document.getElementById('stage-rig');
const evolveGlyphs = Array.from(document.querySelectorAll('.evolve-glyph'));
const ragGlyphs = Array.from(document.querySelectorAll('.rag-glyph'));
const allDropGlyphs = [...evolveGlyphs, ...ragGlyphs];
const beam = document.getElementById('beam');
const introTagline = document.getElementById('intro-tagline');
const ragTails = Array.from(document.querySelectorAll('.rag-tail'));
const ragAnchors = {
  r: document.querySelector('[data-anchor="r"]'),
  a: document.querySelector('[data-anchor="a"]'),
  g: document.querySelector('[data-anchor="g"]'),
};
const tearLayer = document.getElementById('tear-layer');
const tearLeft = document.getElementById('tear-left');
const tearRight = document.getElementById('tear-right');
const tearSeamSvg = document.getElementById('tear-seam-svg');
const introActions = document.getElementById('intro-actions');
const enterLabBtn = document.getElementById('enter-lab-btn');
const introReplayBtn = document.getElementById('intro-replay-btn');
const replayIntroBtn = document.getElementById('replay-intro-btn');
const skipIntroBtn = document.getElementById('skip-intro-btn');

let introTl = null;
let tearTl = null;
let tearStarted = false;
const INTRO_SEEN_KEY = 'evolverag_intro_seen';

function finishIntroImmediately() {
  if (introTl) {
    introTl.kill();
    introTl = null;
  }
  if (tearTl) {
    tearTl.kill();
    tearTl = null;
  }
  if (starRaf) {
    cancelAnimationFrame(starRaf);
    starRaf = null;
  }
  tearStarted = false;
  introActions.classList.remove('ready');
  introCurtain.classList.add('done');
  introCurtain.style.display = 'none';
  tearLayer.style.display = 'none';
  document.body.classList.remove('intro-locked');
  gsap.set('#hero', { clearProps: 'transform,opacity' });
  ScrollTrigger.refresh();
  try {
    sessionStorage.setItem(INTRO_SEEN_KEY, '1');
  } catch (_err) {}
}

function impactJolt(strength = 4) {
  gsap.fromTo(stageRig, { y: strength }, { y: 0, duration: 0.22, ease: 'elastic.out(1, 0.38)' });
}

function dropGlyph(tl, el, startAt, joltPower) {
  const tilt = Number(el.dataset.tilt || 0);
  const offsetX = Number(el.dataset.x || 0);

  tl.fromTo(
    el,
    {
      y: -vh * 0.95,
      x: offsetX,
      rotation: tilt,
      scaleX: 0.9,
      scaleY: 1.15,
      opacity: 1,
      '--impact-opacity': 0,
      '--impact-scale': 0.2,
    },
    {
      y: 0,
      x: 0,
      rotation: 0,
      scaleX: 1.08,
      scaleY: 0.9,
      duration: 0.4,
      ease: 'power4.in',
      onComplete: () => {
        emitImpactSparks(el);
        impactJolt(joltPower);
      },
    },
    startAt
  );

  tl.to(el, { scaleX: 1, scaleY: 1, duration: 0.3, ease: 'back.out(2.2)' }, startAt + 0.4);
  tl.fromTo(
    el,
    { '--impact-opacity': 0.95, '--impact-scale': 1 },
    { '--impact-opacity': 0, '--impact-scale': 1.4, duration: 0.4, ease: 'power2.out' },
    startAt + 0.4
  );
}

function computeRagDeltas() {
  gsap.set(ragGlyphs, { x: 0, y: 0, scale: 1 });
  const fullSize = parseFloat(getComputedStyle(document.getElementById('rag-full')).fontSize);
  const shortSize = parseFloat(getComputedStyle(document.querySelector('.rag-short')).fontSize);
  const scaleRatio = fullSize / shortSize;

  return ragGlyphs.map((glyph) => {
    const key = glyph.dataset.key;
    const anchor = ragAnchors[key];
    const gRect = glyph.getBoundingClientRect();
    const aRect = anchor.getBoundingClientRect();
    return {
      glyph,
      dx: aRect.left + aRect.width / 2 - (gRect.left + gRect.width / 2),
      dy: aRect.top + aRect.height / 2 - (gRect.top + gRect.height / 2),
      scale: scaleRatio,
    };
  });
}

function triggerPaperTear() {
  if (tearStarted) return;
  tearStarted = true;
  if (introTl) introTl.kill();
  if (starRaf) {
    cancelAnimationFrame(starRaf);
    starRaf = null;
  }

  if (prefersReduced) {
    finishIntroImmediately();
    return;
  }

  introActions.classList.remove('ready');
  tearLayer.style.display = '';
  gsap.set(tearLayer, { opacity: 1 });
  gsap.set(tearLeft, { x: '0vw', y: '0vh', rotation: 0, opacity: 1 });
  gsap.set(tearRight, { x: '0vw', y: '0vh', rotation: 0, opacity: 1 });
  gsap.set(tearSeamSvg, { opacity: 1, clipPath: 'inset(0 0 100% 0)' });

  // Hide live stage behind the snapped tear halves right as the rip begins
  gsap.set(openingStage, { opacity: 0 });
  gsap.set('#hero', { scale: 0.985, transformOrigin: 'center center' });

  tearTl = gsap.timeline({
    onComplete: () => {
      introCurtain.classList.add('done');
      introCurtain.style.display = 'none';
      document.body.classList.remove('intro-locked');
      gsap.set('#hero', { clearProps: 'transform' });
      ScrollTrigger.refresh();
      try {
        sessionStorage.setItem(INTRO_SEEN_KEY, '1');
      } catch (_err) {}
    },
  });

  // Step A: Jagged rip zips cleanly from top to bottom down the center seam
  tearTl.to(tearSeamSvg, {
    clipPath: 'inset(0 0 0% 0)',
    duration: 0.28,
    ease: 'power2.in',
  }, 0);

  // Step B: Tear both black cardstock halves apart smoothly on GPU
  tearTl.to(tearSeamSvg, { opacity: 0, duration: 0.16 }, 0.26);

  tearTl.to(
    tearLeft,
    {
      x: '-106vw',
      y: '2vh',
      rotation: -3.5,
      duration: 0.95,
      ease: 'power4.inOut',
    },
    0.24
  );

  tearTl.to(
    tearRight,
    {
      x: '106vw',
      y: '-2vh',
      rotation: 3.5,
      duration: 0.95,
      ease: 'power4.inOut',
    },
    0.24
  );

  // Gently settle the revealed studio hero in sync with the tearing paper
  tearTl.to(
    '#hero',
    {
      scale: 1,
      duration: 0.9,
      ease: 'power3.out',
    },
    0.34
  );
}

function startIntroSequence() {
  if (introTl) introTl.kill();
  if (tearTl) tearTl.kill();
  tearStarted = false;

  document.body.classList.add('intro-locked');
  introCurtain.classList.remove('done');
  introCurtain.style.display = '';
  tearLayer.style.display = '';
  introActions.classList.remove('ready');
  window.scrollTo(0, 0);
  resizeCanvas();
  initStars();

  gsap.set(openingStage, { opacity: 1 });
  gsap.set(tearLayer, { opacity: 0 });
  gsap.set(tearLeft, { x: '0vw', y: '0vh', rotation: 0 });
  gsap.set(tearRight, { x: '0vw', y: '0vh', rotation: 0 });
  gsap.set(tearSeamSvg, { opacity: 0, clipPath: 'inset(0 0 100% 0)' });
  gsap.set(introActions, { xPercent: -50, x: 0, y: 16, opacity: 0 });

  if (!starRaf && !prefersReduced) renderSpace();

  const ragDeltas = computeRagDeltas();

  if (prefersReduced) {
    triggerPaperTear();
    return;
  }

  gsap.set(allDropGlyphs, { opacity: 0, scaleX: 1, scaleY: 1, x: 0, y: 0, rotation: 0 });
  gsap.set(ragTails, { clipPath: 'inset(0 100% 0 0)', opacity: 0, x: -12 });
  gsap.set(beam, { scaleX: 0, opacity: 0 });
  gsap.set(introTagline, { clipPath: 'inset(0 0 100% 0)', opacity: 0, y: 10 });

  introTl = gsap.timeline();

  // 1. Stars rush past viewer
  warpState.speed = 34;
  introTl.to(warpState, { speed: 20, duration: 0.7, ease: 'power2.out' }, 0);

  // 2. RAG foundation letters drop
  [ragGlyphs[1], ragGlyphs[0], ragGlyphs[2]].forEach((el, i) => dropGlyph(introTl, el, 0.48 + i * 0.12, 3));
  introTl.fromTo(beam, { scaleX: 0, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.5, ease: 'expo.out' }, 1.05);

  // 3. EVOLVE letters drop above RAG
  [evolveGlyphs[0], evolveGlyphs[5], evolveGlyphs[2], evolveGlyphs[3], evolveGlyphs[1], evolveGlyphs[4]]
    .forEach((el, i) => dropGlyph(introTl, el, 1.18 + i * 0.11, 5));

  // 4. Fast RAG expand -> RETRIEVAL AUGMENTED GENERATION -> compress back to RAG
  const expandAt = 2.08;
  ragDeltas.forEach(({ glyph, dx, dy, scale }) => {
    introTl.to(glyph, { x: dx, y: dy, scaleX: scale, scaleY: scale, duration: 0.44, ease: 'expo.out' }, expandAt);
  });
  introTl.to(ragTails, { clipPath: 'inset(0 0% 0 0)', opacity: 1, x: 0, duration: 0.34, stagger: 0.03, ease: 'expo.out' }, expandAt + 0.1);

  const compressAt = 2.9;
  introTl.to(ragTails, { clipPath: 'inset(0 100% 0 0)', opacity: 0, x: -10, duration: 0.22, stagger: 0.02, ease: 'power3.in' }, compressAt);
  ragDeltas.forEach(({ glyph }) => {
    introTl.to(glyph, { x: 0, y: 0, scaleX: 1, scaleY: 1, duration: 0.4, ease: 'expo.inOut' }, compressAt + 0.07);
  });
  introTl.add(() => impactJolt(3), compressAt + 0.45);

  // 5. Decelerate stars, reveal tagline & Enter Lab trigger button (waits for user click)
  introTl.to(warpState, { speed: 1.8, duration: 1.0, ease: 'power3.out' }, 2.1);
  introTl.fromTo(
    introTagline,
    { clipPath: 'inset(0 0 100% 0)', opacity: 0, y: 10 },
    { clipPath: 'inset(0 0 0% 0)', opacity: 1, y: 0, duration: 0.45, ease: 'expo.out' },
    compressAt + 0.48
  );
  introTl.fromTo(
    introActions,
    { xPercent: -50, x: 0, y: 16, opacity: 0 },
    {
      xPercent: -50,
      x: 0,
      y: 0,
      opacity: 1,
      duration: 0.48,
      ease: 'expo.out',
      onComplete: () => introActions.classList.add('ready'),
    },
    compressAt + 0.62
  );
}

enterLabBtn.addEventListener('click', triggerPaperTear);
introReplayBtn.addEventListener('click', startIntroSequence);
skipIntroBtn.addEventListener('click', finishIntroImmediately);
replayIntroBtn.addEventListener('click', () => {
  try {
    sessionStorage.removeItem(INTRO_SEEN_KEY);
  } catch (_err) {}
  startIntroSequence();
});
window.addEventListener('keydown', (e) => {
  const curtainVisible = !introCurtain.classList.contains('done') && introCurtain.style.display !== 'none';
  if (!curtainVisible) return;
  if (e.key === 'Escape') {
    finishIntroImmediately();
    return;
  }
  if (e.key === 'r' || e.key === 'R') startIntroSequence();
  if (e.key === 'Enter' && introActions.classList.contains('ready')) triggerPaperTear();
});

/* ---------- Benchmarks Progression Matrix & Eval Explorer ---------- */
const benchRowsBody = document.getElementById('bench-rows-body');
const benchNote = document.getElementById('bench-note');
const benchTestBtn = document.getElementById('bench-test-btn');
const evalList = document.getElementById('eval-list');
const evalCount = document.getElementById('eval-count');
const evalFilterBtns = document.querySelectorAll('#eval-filters .filter-chip');
let selectedBenchVersion = 'v7';
let cachedEvalQuestions = [];

function renderBenchmarks(benchmarks) {
  if (!benchmarks || !benchmarks.length) return;
  benchRowsBody.innerHTML = benchmarks.map((b) => `
    <button type="button" class="bench-row ${b.version === selectedBenchVersion ? 'active' : ''}" data-version="${escapeHtml(b.version)}" data-note="${escapeHtml(b.note)}">
      <span class="bench-label">${escapeHtml(b.label)}</span>
      <span class="bench-num bench-num--dim">${b.chunks}</span>
      <span class="bench-num">${b.hit_rate}%</span>
      <span class="mrr-cell">
        <span class="bench-num">${Number(b.mrr).toFixed(3)}</span>
        <span class="mrr-track"><span class="mrr-fill" style="transform:scaleX(${Math.min(1, Number(b.mrr))});"></span></span>
      </span>
      <span class="bench-num ${b.faithfulness === null ? 'bench-num--dim' : ''}">${b.faithfulness !== null ? `${b.faithfulness}%` : '—'}</span>
    </button>
  `).join('');

  const rows = benchRowsBody.querySelectorAll('.bench-row');
  rows.forEach((row) => {
    row.addEventListener('click', () => {
      rows.forEach((r) => r.classList.remove('active'));
      row.classList.add('active');
      selectedBenchVersion = row.dataset.version;
      benchNote.innerHTML = `<strong>${selectedBenchVersion.toUpperCase()}:</strong> ${escapeHtml(row.dataset.note)}`;
      benchTestBtn.textContent = `Run ${selectedBenchVersion.toUpperCase()} in Playground ↓`;
    });
    row.addEventListener('mouseenter', () => cursor.classList.add('cursor--hover'));
    row.addEventListener('mouseleave', () => cursor.classList.remove('cursor--hover'));
  });

  const activeRow = benchRowsBody.querySelector('.bench-row.active') || rows[rows.length - 1];
  if (activeRow) {
    selectedBenchVersion = activeRow.dataset.version;
    benchNote.innerHTML = `<strong>${selectedBenchVersion.toUpperCase()}:</strong> ${escapeHtml(activeRow.dataset.note)}`;
    benchTestBtn.textContent = `Run ${selectedBenchVersion.toUpperCase()} in Playground ↓`;
  }
}

function renderEvalQuestions(filterType = 'all') {
  const items = filterType === 'all'
    ? cachedEvalQuestions
    : cachedEvalQuestions.filter((q) => q.type === filterType);
  evalCount.textContent = items.length;
  evalList.innerHTML = items.map((item) => {
    const filters = item.filters || {};
    const filterStr = Object.keys(filters).length
      ? ` · filters: ${Object.entries(filters).map(([k, v]) => `${k}=${v}`).join(', ')}`
      : '';
    return `
      <button type="button" class="eval-item" data-question="${escapeHtml(item.question)}" data-category="${escapeHtml(filters.category || 'all')}" data-year="${escapeHtml(filters.year || 'all')}">
        <div class="eval-item-top">
          <span class="eval-id">${escapeHtml(item.id)}</span>
          <span class="eval-type">${escapeHtml(item.type)}</span>
        </div>
        <div class="eval-q">${escapeHtml(item.question)}</div>
        <div class="eval-meta">src: ${escapeHtml(item.expected_source)} · kw: ${escapeHtml(item.expected_keyword)}${escapeHtml(filterStr)}</div>
      </button>
    `;
  }).join('');

  evalList.querySelectorAll('.eval-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      qInput.value = btn.dataset.question;
      vSelect.value = selectedBenchVersion;
      if (typeof setPlaygroundFilters === 'function') {
        setPlaygroundFilters(btn.dataset.category, btn.dataset.year);
      }
      lenis.scrollTo('#playground');
      runQuery();
    });
    btn.addEventListener('mouseenter', () => cursor.classList.add('cursor--hover'));
    btn.addEventListener('mouseleave', () => cursor.classList.remove('cursor--hover'));
  });
}

evalFilterBtns.forEach((chip) => {
  chip.addEventListener('click', () => {
    evalFilterBtns.forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    renderEvalQuestions(chip.dataset.type);
  });
});

benchTestBtn.addEventListener('click', () => {
  vSelect.value = selectedBenchVersion;
  lenis.scrollTo('#playground');
});

/* ---------- Live Playground API ---------- */
const qInput = document.getElementById('q-input');
const vSelect = document.getElementById('v-select');
const catSelect = document.getElementById('cat-select');
const yearSelect = document.getElementById('year-select');
const kInput = document.getElementById('k-input');
const llmToggle = document.getElementById('llm-toggle');
const runBtn = document.getElementById('run-btn');
const compareBtn = document.getElementById('compare-btn');
const statusEl = document.getElementById('status');
const pipelineSteps = document.querySelectorAll('.pipeline-step');
const stepTimes = {
  filter: document.getElementById('t-filter'),
  faiss: document.getElementById('t-faiss'),
  bm25: document.getElementById('t-bm25'),
  rrf: document.getElementById('t-rrf'),
  rerank: document.getElementById('t-rerank'),
  llm: document.getElementById('t-llm'),
};
const stepEls = {
  filter: pipelineSteps[0],
  faiss: pipelineSteps[1],
  bm25: pipelineSteps[2],
  rrf: pipelineSteps[3],
  rerank: pipelineSteps[4],
  llm: pipelineSteps[5],
};
const resultsCard = document.getElementById('results-card');
const chunksList = document.getElementById('chunks-list');
const chunksCountLabel = document.getElementById('chunks-count-label');
const answerCard = document.getElementById('answer-card');
const answerText = document.getElementById('answer-text');
const verdictPill = document.getElementById('verdict-pill');
const gradeEl = document.getElementById('grade');
const compareCard = document.getElementById('compare-card');
const compareGrid = document.getElementById('compare-grid');
const presetChips = document.querySelectorAll('#presets-row .preset-chip');

function setPlaygroundFilters(cat = 'all', yr = 'all') {
  if (catSelect) catSelect.value = cat || 'all';
  if (yearSelect) yearSelect.value = yr ? String(yr) : 'all';
}

presetChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    presetChips.forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    qInput.value = chip.dataset.q || '';
    vSelect.value = chip.dataset.ver || 'v7';
    setPlaygroundFilters(chip.dataset.cat, chip.dataset.year);
    runQuery();
  });
  chip.addEventListener('mouseenter', () => cursor.classList.add('cursor--hover'));
  chip.addEventListener('mouseleave', () => cursor.classList.remove('cursor--hover'));
});

function escapeHtml(s) {
  if (!s) return '';
  return String(s).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}

function resetPipeline() {
  pipelineSteps.forEach((el) => {
    el.classList.remove('visible', 'is-active');
    const badge = el.querySelector('.step-badge');
    if (badge) badge.classList.remove('active');
  });
  Object.values(stepTimes).forEach((el) => { el.textContent = '- ms'; });
  resultsCard.classList.remove('visible');
  answerCard.classList.remove('visible');
  chunksList.innerHTML = '';
  chunksCountLabel.textContent = '';
  answerText.textContent = '';
  gradeEl.innerHTML = '';
}

function activateStep(key, step) {
  const el = stepEls[key];
  el.classList.add('visible');
  const isActive = Boolean(step?.active);
  el.classList.toggle('is-active', isActive);
  const badge = el.querySelector('.step-badge');
  const detail = el.querySelector('.step-detail');
  if (badge) badge.classList.toggle('active', isActive);
  if (detail && step?.detail) detail.textContent = step.detail;
  gsap.fromTo(el, { y: 6 }, { y: 0, duration: 0.25, ease: 'power2.out' });
  stepTimes[key].textContent = `${step?.ms ?? 0} ms`;
}

function renderChunks(chunks) {
  chunksCountLabel.textContent = `${chunks.length} returned`;
  if (!chunks.length) {
    chunksList.innerHTML = '<div class="chunk"><div class="chunk-source">0 chunks passed CrossEncoder cutoff (-11.0). Blocked at Layer 1 before LLM call.</div></div>';
    return;
  }
  chunksList.innerHTML = chunks.map((c) => `
    <div class="chunk">
      <div class="chunk-header">
        <span class="chunk-rank">Rank ${c.rank}${c.score !== null && c.score !== undefined ? ` · ${c.score_type}: ${c.score}` : ''}</span>
        <span class="chunk-source">${escapeHtml(c.source)} &middot; ${escapeHtml(c.category)} &middot; ${escapeHtml(c.year)}${c.section ? ` &middot; ${escapeHtml(c.section)}` : ''}</span>
      </div>
      <div class="chunk-content">${escapeHtml(c.content)}</div>
    </div>
  `).join('');
}

async function runQuery() {
  const question = qInput.value.trim();
  if (!question) return;
  resetPipeline();
  compareCard.classList.remove('visible');
  statusEl.textContent = `Running ${vSelect.value.toUpperCase()} pipeline…`;
  statusEl.className = 'status';

  const payload = {
    question,
    version: vSelect.value,
    category: catSelect.value,
    year: yearSelect.value,
    k: parseInt(kInput.value, 10) || 2,
    use_llm: llmToggle.checked,
  };

  try {
    const res = await fetch('/api/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    statusEl.textContent = `${data.version.toUpperCase()} complete — ${data.total_ms} ms`;
    statusEl.className = 'status ok';

    const steps = [
      { key: 'filter', step: data.pipeline_steps[0] },
      { key: 'faiss', step: data.pipeline_steps[1] },
      { key: 'bm25', step: data.pipeline_steps[2] },
      { key: 'rrf', step: data.pipeline_steps[3] },
      { key: 'rerank', step: data.pipeline_steps[4] },
      { key: 'llm', step: data.pipeline_steps[5] },
    ];

    let delay = 0;
    steps.forEach(({ key, step }) => {
      gsap.delayedCall(delay, () => activateStep(key, step));
      delay += 0.12;
    });

    gsap.delayedCall(delay + 0.08, () => {
      if (data.answer) {
        answerCard.classList.add('visible');
        gsap.fromTo(answerCard, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' });
        answerText.textContent = data.answer;

        const isRefused = (data.chunks || []).length === 0 || /i don't know|enough relevant information/i.test(data.answer);
        verdictPill.textContent = isRefused ? 'REFUSED (GUARDRAIL)' : 'GROUNDED ANSWER';
        verdictPill.classList.toggle('refused', isRefused);

        if (data.grade) {
          gradeEl.innerHTML = `
            <div class="grade-item">
              <span>Faithfulness</span>
              <span class="grade-value ${data.grade.faithfulness === 1 ? 'ok' : 'fail'}">${data.grade.faithfulness}</span>
            </div>
            <div class="grade-item">
              <span>Relevancy</span>
              <span class="grade-value ${data.grade.relevancy === 1 ? 'ok' : 'fail'}">${data.grade.relevancy}</span>
            </div>
            ${data.grade.reason ? `<div class="grade-reason">${escapeHtml(data.grade.reason)}</div>` : ''}
          `;
        } else {
          gradeEl.innerHTML = '';
        }
      }

      resultsCard.classList.add('visible');
      gsap.fromTo(resultsCard, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' });
      renderChunks(data.chunks || []);
    });
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
    statusEl.className = 'status';
  }
}

async function compareV1VsV7() {
  const question = qInput.value.trim();
  if (!question) return;
  statusEl.textContent = 'Comparing V1 Naive vs V7 Production…';
  statusEl.className = 'status';

  const base = {
    question,
    category: catSelect.value,
    year: yearSelect.value,
    k: parseInt(kInput.value, 10) || 2,
    use_llm: llmToggle.checked,
  };

  try {
    const [v1Res, v7Res] = await Promise.all([
      fetch('/api/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...base, version: 'v1' }) }),
      fetch('/api/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...base, version: 'v7' }) }),
    ]);
    if (!v1Res.ok || !v7Res.ok) throw new Error('Compare request failed');
    const [v1, v7] = await Promise.all([v1Res.json(), v7Res.json()]);

    const fmtCol = (d, isV7) => {
      const topChunk = d.chunks?.[0];
      const topSummary = topChunk
        ? `Rank 1: ${topChunk.source}${topChunk.score !== null ? ` (${topChunk.score_type} ${topChunk.score})` : ''}`
        : '0 chunks (Layer 1 cutoff blocked)';
      const body = d.answer ? d.answer : (topChunk ? topChunk.content : 'No chunks returned.');
      return `
        <div class="compare-col ${isV7 ? 'compare-col--v7' : ''}">
          <div class="compare-head">
            <span>${d.version.toUpperCase()}</span>
            <span>${d.total_ms} ms</span>
          </div>
          <div class="compare-body">${escapeHtml(body)}</div>
          <div class="compare-meta">${escapeHtml(topSummary)}</div>
        </div>
      `;
    };

    compareGrid.innerHTML = fmtCol(v1, false) + fmtCol(v7, true);
    compareCard.classList.add('visible');
    gsap.fromTo(compareCard, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' });
    statusEl.textContent = `Comparison complete — V1 (${v1.total_ms} ms) vs V7 (${v7.total_ms} ms)`;
    statusEl.className = 'status ok';
  } catch (err) {
    statusEl.textContent = `Compare error: ${err.message}`;
    statusEl.className = 'status';
  }
}

runBtn.addEventListener('click', runQuery);
compareBtn.addEventListener('click', compareV1VsV7);
qInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runQuery(); }
});

/* ---------- Hero Architecture Matrix & Smooth Jump CTAs ---------- */
const archStages = document.querySelectorAll('.arch-stage');
const archNote = document.getElementById('arch-note');
const archTestBtn = document.getElementById('arch-test-btn');
let selectedHeroVersion = 'v3';

archStages.forEach((btn) => {
  btn.addEventListener('click', () => {
    archStages.forEach((s) => s.classList.remove('active'));
    btn.classList.add('active');
    selectedHeroVersion = btn.dataset.version || 'v7';
    archNote.innerHTML = `<strong>${selectedHeroVersion.toUpperCase()}:</strong> ${btn.dataset.note || ''}`;
    archTestBtn.textContent = `Try ${selectedHeroVersion.toUpperCase()} in Playground →`;
  });
  btn.addEventListener('mouseenter', () => cursor.classList.add('cursor--hover'));
  btn.addEventListener('mouseleave', () => cursor.classList.remove('cursor--hover'));
});

document.getElementById('hero-to-playground').addEventListener('click', () => {
  lenis.scrollTo('#playground');
});
document.getElementById('hero-to-benchmarks').addEventListener('click', () => {
  lenis.scrollTo('#benchmarks');
});
archTestBtn.addEventListener('click', () => {
  vSelect.value = selectedHeroVersion;
  lenis.scrollTo('#playground');
});

/* ---------- Live Backend Telemetry ---------- */
async function syncBackendStatus() {
  const coord = document.getElementById('api-coord');
  const heroPill = document.getElementById('hero-llm-pill');
  try {
    const res = await fetch('/api/benchmark');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    cachedEvalQuestions = data.eval_questions || [];
    renderBenchmarks(data.benchmarks || []);
    renderEvalQuestions('all');
    const llmState = data.llm_available ? 'LLM READY' : 'RETRIEVAL ONLY';
    coord.innerHTML = `<span class="status-dot"></span>${data.benchmarks.length} VERSIONS · ${llmState}`;
    if (heroPill) {
      heroPill.textContent = data.llm_available ? 'GEMINI -> GROQ LLM ONLINE' : 'RETRIEVAL-ONLY MODE';
      heroPill.classList.toggle('live', Boolean(data.llm_available));
    }
  } catch (_err) {
    coord.innerHTML = '<span class="status-dot"></span>API OFFLINE';
    if (heroPill) heroPill.textContent = 'API OFFLINE';
  }
}

window.addEventListener('resize', () => {
  resizeCanvas();
  initStars();
});

syncBackendStatus();

const alreadySeen = (() => {
  try {
    return sessionStorage.getItem(INTRO_SEEN_KEY) === '1';
  } catch (_err) {
    return false;
  }
})();

if (alreadySeen || prefersReduced) {
  finishIntroImmediately();
} else {
  resizeCanvas();
  initStars();
  renderSpace();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(startIntroSequence);
  } else {
    window.addEventListener('load', startIntroSequence);
  }
}
