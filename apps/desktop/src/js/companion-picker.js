// 试听按钮和选择标签分开，试听未选中的角色也不会保存设置。
customElements.define('companion-picker', class extends HTMLElement {
  connectedCallback() {
    const cards = [miaomiao, kurapika].map(({character, name, sample}) => `
      <div class="companion-card" data-role="${character}">
        <label>
          <input type="radio" name="companion" data-ball-character value="${character}" aria-label="${name}" disabled>
          <span class="companion-portrait" aria-hidden="true"><span class="companion-sprite"></span></span>
          <strong>${name}</strong>
          <span class="companion-sample">${sample.text}</span>
        </label>
        <button type="button" class="companion-listen" aria-label="试听${name}日语配音" aria-pressed="false">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
            <path d="M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6M19 6q6 6 0 12"/>
            <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" stroke="none"/>
          </svg><span>试听</span>
        </button>
      </div>`).join('');
    this.innerHTML = `
      <fieldset class="companion-options">
        <legend>悬浮球角色</legend>
        <div class="companion-grid">
          ${cards}
          <label class="companion-random">
            <input type="radio" name="companion" data-ball-character value="random" aria-label="每日随机" disabled>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
              <path d="M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2c2.4 0 3.7-1.6 5-3.2M14 9c1.4-1.7 2.5-3 5-3h2m-3-3 3 3-3 3"/>
            </svg>
            <strong>每日随机</strong><span>每天选一位，当天保持不变</span>
          </label>
        </div>
      </fieldset>
      <div class="setting-row">
        <div class="setting-name">角色日语配音<small>双击角色查看今日进度。关闭配音后仍显示中文气泡。</small></div>
        <input aria-label="角色日语配音" type="checkbox" data-ball-voice disabled>
      </div>`;
    const radios = this.querySelectorAll('[data-ball-character]');
    const voice = this.querySelector('[data-ball-voice]');
    let saved;
    const render = value => {
      saved = value;
      for (const radio of radios) {
        radio.checked = radio.value === value.character;
        radio.disabled = false;
      }
      voice.checked = value.voice;
      voice.disabled = false;
    };
    window.water.floatingBallCompanion().then(render).catch(error => toast(error.message));
    this.onchange = async () => {
      this.stop();
      const next = {character:this.querySelector('[data-ball-character]:checked').value, voice:voice.checked};
      for (const field of [...radios, voice]) field.disabled = true;
      try {
        await window.water.setFloatingBallCompanion(next);
        render(next);
      } catch (error) {
        render(saved);
        toast(error.message);
      }
    };
    for (const role of [miaomiao, kurapika]) {
      const card = this.querySelector(`[data-role="${role.character}"]`);
      const button = card.querySelector('button');
      button.onclick = () => {
        const playing = this.active === button;
        this.stop();
        if (playing) return;
        this.active = button;
        button.setAttribute('aria-pressed', 'true');
        button.querySelector('span').textContent = '停止';
        companionVoice.activate();
        companionVoice.play(role.sample.url, () => this.sip(card), error => {
          this.stop();
          if (error) toast('暂时无法试听，请稍后再试');
        });
      };
    }
    this.events = new AbortController();
    const options = {signal:this.events.signal};
    document.addEventListener('keydown', e => { if (e.key === 'Escape') this.stop(); }, options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.stop(); }, options);
    window.addEventListener('pagehide', () => this.stop(), options);
  }

  sip(card) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const duration = sipSequence.reduce((sum, [,ms]) => sum + ms, 0);
    let elapsed = 0;
    const frames = sipSequence.map(([pose, ms]) => {
      const offset = elapsed / duration;
      elapsed += ms;
      return {offset, backgroundPosition:sipPosition(pose), easing:'step-end'};
    });
    this.animation = card.querySelector('.companion-sprite').animate(frames, duration);
  }

  stop() {
    if (!this.active) return;
    companionVoice.stop();
    this.animation?.cancel();
    this.active.setAttribute('aria-pressed', 'false');
    this.active.querySelector('span').textContent = '试听';
    this.active = undefined;
  }

  disconnectedCallback() {
    this.events.abort();
    this.stop();
  }
});
