(() => {
  const ball = document.getElementById('water-ball');
  const percentage = document.getElementById('percentage');
  const caption = document.getElementById('caption');
  const water = ball.querySelector('.water');
  const wave = ball.querySelector('.wave-front');
  const rain = document.getElementById('rain-canvas');
  const context = rain.getContext('2d');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const character = document.getElementById('miaomiao');
  const dialog = document.getElementById('drink-summary');
  const closeButton = dialog.querySelector('button');
  const stage = ball.parentElement;
  let companion = miaomiao, voiceEnabled = false, dialogue, preference, daily;
  let dragging = false, sipStep = -1, sipRequest, sipPrevious, elapsed = 0, sipRecord;

  // 原画为四列三行，整帧切换。低帧率时延长播放，不跨过中间姿势。
  function showSipFrame(index) {
    character.style.backgroundPosition = sipPosition(index);
  }
  function advanceSip(now) {
    const duration = sipSequence[sipStep][1];
    if (sipPrevious !== undefined) elapsed += Math.min(now - sipPrevious, 70);
    sipPrevious = now;
    if (elapsed >= duration) {
      elapsed -= duration;
      sipStep++;
      if (sipStep === sipSequence.length) { finishSip(); return; }
      showSipFrame(sipSequence[sipStep][0]);
    }
    sipRequest = requestAnimationFrame(advanceSip);
  }
  function resetSip() {
    cancelAnimationFrame(sipRequest);
    sipRecord = undefined;
    sipPrevious = undefined; sipStep = -1; elapsed = 0;
    showSipFrame(0);
  }
  function finishSip() {
    const record = sipRecord;
    resetSip();
    if (record) showSummary(record);
  }
  function drink(record) {
    if (document.hidden) return;
    if (motion.matches) { showSummary(record); return; }
    sipRecord = record;
    sipStep = 0;
    if (!dragging) sipRequest = requestAnimationFrame(advanceSip);
  }
  motion.addEventListener('change', finishSip);
  let state, displayedAmount = 0, displayedGoal = 2000, saving = false, animation, frame, rainStarted = 0, previous = 0, errorUntil = 0;
  let drops = [], splashes = [], raining = false, pointer, dragUntil = 0, stateKey, introUntil = 0, introPending = false, saveSerial = 0;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const ease = t => t * t * (3 - 2 * t);
  const interpolate = (from, to, tangent, t) => from + (to - from) * ease(t) + tangent * t * (1 - t) ** 2;
  function localDay(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  function summary(next) {
    const day = localDay();
    const goalDay = Object.keys(next.goals).filter(key => key <= day).sort().at(-1);
    const today = next.records.filter(record => record.day === day);
    return {day, today, amount:today.reduce((sum, record) => sum + record.amount, 0), goal:Number(next.goals[goalDay] || next.settings.goal), key:`${day}:${next.account?.user.id ?? 'local'}`};
  }
  let dismissTimer, dialogRecord, expanded = false, sizedFor = companion, resizing = Promise.resolve();
  function resizeSummary(open) {
    if (expanded === open && sizedFor === companion) return resizing;
    expanded = open;
    sizedFor = companion;
    const character = companion.character;
    // 依次处理展开和收起，快速切换角色或开始拖动时以最后一次请求为准。
    resizing = resizing.then(async () => {
      const {side, offset} = await api.core.invoke('layout_floating_ball', {open, character});
      if (open) stage.dataset.summary = side;
      else delete stage.dataset.summary;
      stage.style.setProperty('--offset', offset + 'px');
    }).catch(error => {
      sizedFor = undefined;
      console.warn('调整悬浮球窗口失败', error);
    });
    return resizing;
  }
  function resetSummary() {
    clearTimeout(dismissTimer);
    companionVoice.stop();
    dialogue = undefined;
    dialog.hidden = true;
    dialogRecord = undefined;
  }
  function hideSummary() {
    resetSummary();
    return resizeSummary(false);
  }
  // 只在悬浮球窗口抽取，按饮水记录的本地日期保存，重启或临时切换角色不重抽。
  function dailyCharacter(day) {
    if (daily?.day === day) return daily.character;
    const key = 'qingyin.daily-companion';
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved?.day === day && ['miaomiao', 'kurapika'].includes(saved.character)) {
        daily = saved;
        return daily.character;
      }
    } catch (error) { console.warn('无法读取今日角色', error); }
    daily = {day, character: Math.random() < .5 ? 'miaomiao' : 'kurapika'};
    try { localStorage.setItem(key, JSON.stringify(daily)); }
    catch (error) { console.warn('无法保存今日角色', error); }
    return daily.character;
  }
  function applyCompanion(value, day = localDay()) {
    preference = value;
    const role = value?.character === 'random' ? dailyCharacter(day) : value?.character;
    const next = role === 'kurapika' ? kurapika : miaomiao;
    if (companion !== next) {
      companion.reset();
      companion = next;
      hideSummary();
      stage.dataset.character = next.character;
      character.setAttribute('aria-label', next.name + '，双击查看今日饮水，按住拖动');
    }
    voiceEnabled = value?.voice === true;
    if (!voiceEnabled) companionVoice.stop();
  }
  function volume(amount) {
    const value = document.createElement('strong');
    const unit = document.createElement('small');
    unit.textContent = 'ml';
    value.append(`${amount} `, unit);
    return value;
  }
  function updateLine(id, prefix, amount, suffix = '') {
    const line = document.getElementById(id);
    // 避免每秒的相同状态广播触发屏幕阅读器重复播报。
    if (amount === undefined) {
      if (line.textContent !== prefix) line.textContent = prefix;
      return;
    }
    if (line.textContent === `${prefix}${amount} ml${suffix}`) return;
    line.replaceChildren(prefix, volume(amount), suffix);
  }
  function renderSummary({today, amount, goal}) {
    // 取实际记录，水位动画中的百分比和云端同步前后的差值都不能代表本次饮水量。
    const current = dialogRecord && today.find(item => item.id === dialogRecord.id);
    const last = current ?? today.reduce((latest, item) =>
      Date.parse(latest?.at) > Date.parse(item.at) ? latest : item, null);
    // 状态每秒刷新，只有主动打开气泡才选择下一句。
    dialogue ??= companion.select({today, amount, goal}, current, last);
    if (companion === kurapika) {
      updateLine('drink-amount', current ? '这杯 ' : last ? '上次 ' : '今天还没记录', last?.amount);
    } else if (current) updateLine('drink-amount', '咕嘟～这次喝了 ', current.amount);
    else if (last) updateLine('drink-amount', '上次喝了 ', last.amount, ' 哦～');
    else updateLine('drink-amount', '今天的第一杯在等你哦～');
    const total = document.getElementById('drink-total');
    const rest = goal - amount;
    if (total.dataset.progress !== `${amount}/${goal}`) {
      total.dataset.progress = `${amount}/${goal}`;
      total.replaceChildren('今日 ', volume(amount), ...(rest > 0 ? ['　还差 ', volume(rest)] : ['　已达标']));
    }
    updateLine('drink-remaining', dialogue.text);
  }
  function showSummary(record) {
    if (!state || document.hidden || dragging || (!record && performance.now() < dragUntil)) return;
    const value = summary(state);
    if (value.key !== stateKey) return;
    resetSummary();
    dialogRecord = record;
    renderSummary(value);
    resizeSummary(true).then(() => {
      if (expanded && stage.dataset.summary) dialog.hidden = false;
    });
    dismissTimer = setTimeout(hideSummary, 5000);
    if (voiceEnabled) {
      if (!record) companionVoice.activate();
      companionVoice.play(dialogue.url, duration => {
        clearTimeout(dismissTimer);
        dismissTimer = setTimeout(hideSummary, Math.max(5000, duration * 1000 + 400));
      });
    }
  }
  closeButton.addEventListener('click', hideSummary);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideSummary(); });
  character.addEventListener('dblclick', event => {
    if (event.button === 0) { event.preventDefault(); showSummary(); }
  });
  character.addEventListener('keydown', event => {
    if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); showSummary(); }
  });
  function level(amount, goal) {
    const ratio = goal > 0 ? Math.max(0, amount / goal) : 0;
    if (ratio >= 1) return -12;
    // 按球体容积反求最终水位；加水过程中在起止水位之间连续插值。
    let low = 0, high = 1;
    for (let i = 0; i < 24; i++) {
      const height = (low + high) / 2;
      if (height * height * (3 - 2 * height) < ratio) low = height;
      else high = height;
    }
    return (1 - (low + high) / 2) * 100;
  }
  function paint(amount, goal, waterLevel = level(amount, goal)) {
    displayedAmount = amount; displayedGoal = goal;
    const ratio = goal > 0 ? Math.max(0, amount / goal) : 0, percent = Math.floor(ratio * 100 + 1e-7);
    ball.style.setProperty('--level', `${waterLevel}%`);
    ball.dataset.empty = String(amount <= 0);
    ball.dataset.full = String(ratio >= 1);
    ball.dataset.progress = String(ratio);
    percentage.textContent = `${percent}%`;
    caption.textContent = performance.now() < errorUntil ? '记录失败，请重试' : saving ? '正在记录' : animation ? animation.mode === 'drain' ? '水量调整中' : raining ? '雨水补给中' : '水量上升中' : ratio >= 1 ? '今日已达标' : '今日饮水';
    ball.setAttribute('aria-valuenow', String(Math.min(100, percent)));
    ball.setAttribute('aria-valuetext', `${Math.round(amount)} / ${goal} 毫升，${percent}%`);
  }
  function setRain(value) {
    if (raining === value) return;
    raining = value;
    ball.dataset.raining = String(value);
    window.dispatchEvent(new CustomEvent('water-rain', {detail:{raining:value}}));
  }
  function stopEffects() {
    cancelAnimationFrame(frame); frame = undefined; animation = undefined;
    setRain(false); rain.hidden = true; introUntil = 0; drops = []; splashes = [];
    ball.dataset.draining = 'false';
    ball.classList.remove('is-filling'); ball.setAttribute('aria-busy', String(saving));
  }
  function receive(next) {
    const first = !state, oldKey = stateKey;
    state = next;
    const value = summary(next);
    if (preference?.character === 'random' && daily?.day !== value.day) applyCompanion(preference, value.day);
    stateKey = value.key;
    if (oldKey && value.key !== oldKey) {
      const fromLevel = new DOMMatrixReadOnly(getComputedStyle(water).transform).m42 / 124 * 100;
      const ratio = displayedGoal > 0 ? displayedAmount / displayedGoal : 0;
      introPending = false; saveSerial++; saving = false; stopEffects(); resetSip(); hideSummary();
      companion.reset();
      // 不同账户的目标可能不同，保留画面中的比例，再过渡到新账户的后台快照。
      displayedAmount = ratio * value.goal; displayedGoal = value.goal;
      if (motion.matches || document.hidden) { paint(value.amount, value.goal); return; }
      beginFill(value, fromLevel, value.amount < displayedAmount ? 'drain' : 'sync');
      startEffects('sync'); return;
    }
    if (!dialog.hidden) renderSummary(value);
    if (first && value.amount > 0 && !motion.matches) introPending = true;
    if (introPending) { if (document.hidden) paint(0, value.goal, 100); else startIntro(value); return; }
    // 原生窗口每秒广播状态；保存响应和重复广播不能让水位提前跳到终点。
    if (saving) return;
    const retarget = Boolean(animation);
    if (animation) {
      if (animation.to === value.amount && animation.goal === value.goal) return;
    }
    if (value.amount < displayedAmount || retarget) {
      const fromLevel = new DOMMatrixReadOnly(getComputedStyle(water).transform).m42 / 124 * 100;
      const draining = value.amount < displayedAmount;
      beginFill(value, fromLevel, draining ? 'drain' : 'sync');
      setRain(false); rain.hidden = true; startEffects('sync');
      return;
    }
    paint(value.amount, value.goal);
  }
  // 前层波浪的视口上移了 8 像素，路径的基线正好落在水层原点。
  // 每帧只读取一次位移，同一条鱼的头、躯干和尾鳍分别按横坐标取水深。
  function readWaterSurface() {
    const level = new DOMMatrixReadOnly(getComputedStyle(water).transform).m42;
    const shift = new DOMMatrixReadOnly(getComputedStyle(wave).transform).m41;
    // 前层每 3.8 秒向左移动一个周期，预测鱼游到目标位置时的波面。
    const speed = motion.matches ? 0 : 124 / 3.8;
    const at = (x, ahead = 0) => {
      const local = ((x - shift + speed * ahead) % 124 + 124) % 124, t = (local % 62) / 62;
      return level + (local < 62 ? -24 : 24) * t * (1 - t);
    };
    return {level, shift, at};
  }
  window.readWaterSurface = readWaterSurface;
  function drawRain(now, dt, intensity) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (rain.width !== Math.round(124 * ratio)) { rain.width = Math.round(124 * ratio); rain.height = Math.round(124 * ratio); }
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, 124, 124);
    if (motion.matches) return;
    const {at} = readWaterSurface();
    const waveSurface = x => clamp(at(x), 8, 121);
    context.lineCap = 'round'; context.lineWidth = .9;
    for (const drop of drops) {
      if (drop.wait > 0) { drop.wait -= dt; continue; }
      drop.y += drop.speed * dt;
      drop.x += drop.drift * dt;
      if (drop.y >= waveSurface(drop.x)) {
        if (intensity > .1) splashes.push({x:drop.x, age:0, size:drop.size});
        drop.x = 10 + Math.random() * 104; drop.y = -8;
        drop.wait = (1 - intensity) * .45 + Math.random() * .08;
      }
      // 尖细的上端收向饱满的下端，用弧面与浅绿色反光表现水滴厚度。
      const x = drop.x, y = drop.y, width = 1.15 * drop.size, height = 6 * drop.size;
      context.globalAlpha = intensity * drop.opacity; context.fillStyle = '#78ad90';
      context.beginPath(); context.moveTo(x, y - height);
      context.bezierCurveTo(x - width * .15, y - height * .55, x - width, y - height * .4, x - width, y - width);
      context.bezierCurveTo(x - width, y + width / 3, x + width, y + width / 3, x + width, y - width);
      context.bezierCurveTo(x + width, y - height * .4, x + width * .15, y - height * .55, x, y - height);
      context.closePath(); context.fill();
      context.strokeStyle = '#b4d6bf'; context.lineWidth = .35 * drop.size;
      context.beginPath(); context.moveTo(x - width * .15, y - height * .5);
      context.quadraticCurveTo(x - width * .65, y - height * .28, x - width * .4, y - width * .7); context.stroke();
    }
    context.globalAlpha = 1; context.lineWidth = .8;
    splashes = splashes.filter(splash => (splash.age += dt) < .42);
    for (const splash of splashes) {
      const progress = splash.age / .42;
      context.strokeStyle = `rgba(120,173,144,${(1 - progress) * intensity * .9})`;
      context.beginPath(); context.ellipse(splash.x, waveSurface(splash.x) + 1, (1 + progress * 4) * splash.size, .5 + progress, 0, 0, Math.PI * 2); context.stroke();
    }
  }
  function tick(now) {
    const dt = previous ? Math.min(.04, (now - previous) / 1000) : 0; previous = now;
    let intensity = ease(clamp((now - rainStarted) / 300, 0, 1));
    if (animation) {
      const progress = motion.matches ? 1 : clamp((now - animation.start) / animation.duration, 0, 1);
      const amount = interpolate(animation.from, animation.to, animation.amountTangent, progress);
      let waterLevel = interpolate(animation.fromLevel, animation.toLevel, animation.levelTangent, progress);
      // 超额记录先减回目标，球体仍保持满水；低于目标后才连续露出水面。
      if (animation.mode === 'drain' && animation.from >= animation.goal && animation.to < animation.goal) {
        const remaining = clamp((animation.goal - amount) / (animation.goal - animation.to), 0, 1);
        waterLevel = Math.min(0, animation.fromLevel) + (animation.toLevel - Math.min(0, animation.fromLevel)) * remaining;
      }
      paint(amount, animation.goal, waterLevel);
      if (!saving) intensity *= 1 - ease(clamp((progress - .82) / .18, 0, 1));
      if (displayedAmount >= displayedGoal) { setRain(false); rain.hidden = true; }
      if (progress >= 1) {
        if (saving) { animation = undefined; }
        else { stopEffects(); const value = summary(state); paint(value.amount, value.goal); return; }
      }
    }
    if (!rain.hidden) drawRain(now, dt, intensity);
    if (saving || animation) frame = requestAnimationFrame(tick);
  }
  function startEffects(kind = 'rain') {
    cancelAnimationFrame(frame); previous = 0;
    if (kind === 'intro') introUntil = performance.now() + 8200;
    else if (kind === 'rain') { rainStarted = performance.now(); rain.hidden = motion.matches; setRain(!motion.matches); }
    drops = Array.from({length:48}, () => {
      const size = .65 + Math.random() * .8;
      return {x:10 + Math.random() * 104, y:-8 - Math.random() * 16, size, opacity:.45 + size * .35, speed:65 + size * 55, drift:(Math.random() - .5) * 5, wait:Math.random() * .35};
    });
    splashes = [];
    frame = requestAnimationFrame(tick);
  }
  function startIntro(value) {
    introPending = false;
    if (value.amount <= 0 || motion.matches) { paint(value.amount, value.goal); return; }
    paint(0, value.goal, 100); beginFill(value, 100); startEffects('intro');
  }
  function beginFill(target, fromLevel, mode = 'fill') {
    const now = performance.now(), old = animation, duration = mode === 'drain' ? 3600 : 8000, toLevel = level(target.amount, target.goal);
    const t = old ? clamp((now - old.start) / old.duration, 0, 1) : 0;
    const tangent = (from, to, previousFrom, previousTo, previousTangent) => {
      if (!old) return 0;
      const velocity = ((previousTo - previousFrom) * 6 * t * (1 - t) + previousTangent * (1 - t) * (1 - 3 * t)) / old.duration;
      return Math.sign(to - from) * clamp(velocity * Math.sign(to - from) * duration, 0, Math.abs(to - from) * 3);
    };
    // 追加饮水时保留当前上升速度，用单调曲线接到新终点，不倒退或重新从静止起步。
    animation = {from:displayedAmount, to:target.amount, goal:target.goal, fromLevel, toLevel, start:now + (old || mode === 'drain' ? 0 : 200), duration, mode,
      amountTangent:tangent(displayedAmount, target.amount, old?.from, old?.to, old?.amountTangent),
      levelTangent:tangent(fromLevel, toLevel, old?.fromLevel, old?.toLevel, old?.levelTangent)};
    // 水位与数字共享时钟，首次打开和双击加水都从当前显示值平缓增长。
    ball.classList.add('is-filling'); ball.setAttribute('aria-busy', 'true');
    ball.dataset.draining = String(mode === 'drain');
    paint(displayedAmount, target.goal, fromLevel);
  }
  const api = window.__TAURI__;
  if (!api) return;
  document.addEventListener('contextmenu', event => event.preventDefault());
  async function addDrink() {
    if (!state || saving || sipStep >= 0 || dragging || animation && animation.mode !== 'drain' && performance.now() >= introUntil || performance.now() < dragUntil) return;
    hideSummary();
    if (voiceEnabled) companionVoice.activate();
    const origin = summary(state).key;
    const request = ++saveSerial;
    const alreadyFull = displayedAmount >= displayedGoal;
    const rainWasActive = raining;
    saving = true; errorUntil = 0; ball.setAttribute('aria-busy', 'true'); caption.textContent = '正在记录';
    if (!alreadyFull) startEffects();
    try {
      const next = await api.core.invoke('add_floating_ball_water', {expectedAccount:state.account?.user.id ?? null});
      if (request !== saveSerial) return;
      saving = false;
      if (summary(state).key !== origin || summary(next).key !== origin) { stopEffects(); const current = summary(state); paint(current.amount, current.goal); return; }
      state = next; const target = summary(next);
      drink(target.today.at(-1));
      if (alreadyFull && target.amount >= target.goal || motion.matches || document.hidden) { stopEffects(); paint(target.amount, target.goal); return; }
      beginFill(target, new DOMMatrixReadOnly(getComputedStyle(water).transform).m42 / 124 * 100, target.amount < displayedAmount ? 'drain' : 'fill');
    } catch (error) {
      if (request !== saveSerial) return;
      saving = false; errorUntil = performance.now() + 3000;
      if (animation && (animation.mode === 'drain' || performance.now() < introUntil)) {
        if (!rainWasActive) { setRain(false); rain.hidden = true; drops = []; splashes = []; }
        paint(displayedAmount, displayedGoal, new DOMMatrixReadOnly(getComputedStyle(water).transform).m42 / 124 * 100);
      } else { stopEffects(); const current = summary(state); paint(current.amount, current.goal); }
      console.warn('悬浮球加水失败', error);
    }
  }
  ball.addEventListener('dblclick', event => { if (event.button === 0) { event.preventDefault(); addDrink(); } });
  function endDrag() {
    if (!dragging) return;
    dragging = false; dragUntil = performance.now() + 400;
    if (sipStep >= 0) sipRequest = requestAnimationFrame(advanceSip);
  }
  function clearPointer(event) {
    if (!pointer || (event.pointerId !== undefined && event.pointerId !== pointer.id)) return;
    const {target, id} = pointer;
    pointer = undefined;
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    endDrag();
  }
  // 在开始拖动的位移阈值之前就阻止 WebKit 选字，保留双击和指针捕获。
  stage.addEventListener('selectstart', event => event.preventDefault());
  stage.addEventListener('mousedown', event => {
    if (event.button === 0) event.preventDefault();
  });
  stage.addEventListener('pointerdown', event => {
    const target = event.target.closest('#water-ball, #miaomiao');
    if (!target || dragging || event.button !== 0 || !event.isPrimary) return;
    const rect = stage.getBoundingClientRect();
    pointer = {target, id:event.pointerId, x:event.screenX, y:event.screenY,
      anchor:{x:event.clientX - rect.left, y:event.clientY - rect.top}};
    target.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove', async event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (!(event.buttons & 1)) { clearPointer(event); return; }
    if (!dragging) {
      if (Math.hypot(event.screenX - pointer.x, event.screenY - pointer.y) < 5) return;
      dragging = true;
      cancelAnimationFrame(sipRequest); sipPrevious = undefined;
      const active = pointer;
      active.resizing = true;
      await hideSummary();
      if (pointer !== active) return;
      active.resizing = false;
    }
    if (pointer.resizing) return;
    if (window.qingyinMacDrag) {
      // 保留按下时的抓取点，原生层使用指针所在屏幕的工作区。
      api.core.invoke('move_floating_ball', pointer.anchor).catch(error => {
        console.warn('悬浮球移动失败', error); clearPointer(event);
      });
      return;
    }
    const {target, id} = pointer;
    pointer = undefined;
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    api.window.getCurrentWindow().startDragging().catch(error => console.warn('悬浮球拖动失败', error)).finally(endDrag);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(type, clearPointer);
  window.addEventListener('blur', clearPointer);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { resetSip(); hideSummary(); clearPointer({}); }
    if (document.hidden && animation) { stopEffects(); const current = summary(state); paint(current.amount, current.goal); }
    else if (!document.hidden && introPending && state) startIntro(summary(state));
  });
  async function initialize() {
    let received = false;
    await api.event.listen('state-changed', event => { received = true; receive(event.payload); });
    const initial = await api.core.invoke('get_state');
    if (!received) receive(initial);
  }
  async function loadCompanion() {
    let changed = false;
    await api.event.listen('floating-ball-companion', event => {
      changed = true;
      applyCompanion(event.payload);
    });
    const initial = await api.core.invoke('floating_ball_companion');
    if (!changed) applyCompanion(initial);
  }
  loadCompanion().catch(error => console.warn('读取悬浮球角色失败', error));
  initialize().catch(() => { percentage.textContent = '—'; caption.textContent = '等待同步'; });
  setInterval(() => { if (state) receive(state); }, 1000);
})();
