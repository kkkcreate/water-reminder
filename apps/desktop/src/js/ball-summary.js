(async () => {
  const api = window.__TAURI__;
  const dialog = document.getElementById('drink-summary');
  let revision = 0;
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
    if (amount == null) {
      if (line.textContent !== prefix) line.textContent = prefix;
      return;
    }
    if (line.textContent === `${prefix}${amount} ml${suffix}`) return;
    line.replaceChildren(prefix, volume(amount), suffix);
  }
  function render(data) {
    if (!data?.content || data.revision <= revision) return;
    revision = data.revision;
    const {character, current, last, amount, goal, text} = data.content;
    document.body.dataset.character = character;
    document.body.dataset.summary = data.side;
    if (character === 'kurapika') {
      updateLine('drink-amount', current ? '这杯 ' : last ? '上次 ' : '今天还没记录', last);
    } else if (current) updateLine('drink-amount', '咕嘟～这次喝了 ', last);
    else if (last) updateLine('drink-amount', '上次喝了 ', last, ' 哦～');
    else updateLine('drink-amount', '今天的第一杯在等你哦～');
    const total = document.getElementById('drink-total');
    const rest = goal - amount;
    if (total.dataset.progress !== `${amount}/${goal}`) {
      total.dataset.progress = `${amount}/${goal}`;
      total.replaceChildren('今日 ', volume(amount), ...(rest > 0 ? ['　还差 ', volume(rest)] : ['　已达标']));
    }
    updateLine('drink-remaining', text);

    if (dialog.hidden) dialog.hidden = false;
    api.core.invoke('present_ball_summary', {revision}).catch(error => console.warn('显示饮水详情失败', error));
  }
  const dismiss = () => api.core.invoke('dismiss_ball_summary');
  dialog.querySelector('button').addEventListener('click', dismiss);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') dismiss(); });
  document.addEventListener('contextmenu', event => event.preventDefault());
  await api.event.listen('ball-summary-side', event => { document.body.dataset.summary = event.payload; });
  await api.event.listen('ball-summary-content', event => render(event.payload));
  render(await api.core.invoke('ball_summary_snapshot'));
})().catch(error => console.warn('打开饮水详情失败', error));
