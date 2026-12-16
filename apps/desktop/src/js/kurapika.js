// 每组台词的顺序与 assets/kurapika 下的日语配音编号一致。
const kurapika = (() => {
  const lines = {
    start: ['今天也互相提醒，如何？', '出发前，先喝点水。', '第一杯，我陪你喝。', '倒两杯吧。另一杯给我。'],
    first: ['你比我的提醒早了一步。', '看来，你还记得约定。', '这次倒是你提醒了我。', '嗯。我的杯子也空了。'],
    drink: ['你专心做事。我来记。', '慢一点。我等你。', '下次也由我提醒你。', '……好，我也喝一口。'],
    progress: ['我核对过了，数目没错。', '上次那杯，我算进去了。', '先别看数字。你渴吗？', '需要我再提醒你吗？'],
    again: ['又要核对一遍？', '放心，数字没变。', '……你在看我的杯子？', '这样啊。那就换你监督我。'],
    pause: ['先停一下。水在手边吗？', '你又把自己排在最后了。', '一忙就忘。……我也一样。', '先歇一会儿。我有点担心。'],
    goal: ['我就知道，你会守约。', '说到做到。值得信赖。', '……嗯。这样我就放心了。', '明天也拜托你提醒我。'],
    extra: ['约定里可没有逞强这一条。', '不用向我证明什么。', '不必追着数字跑。', '别勉强。你比数字重要。'],
    late: ['还醒着？……我也是。', '劝你休息，我似乎没资格。', '雷欧力会把我俩一起骂的。', '我放下书，你也歇一会儿。']
  };
  const positions = new Map();
  let previous, context, ready, source, serial = 0;

  function select({today, amount, goal}, current, last, now = Date.now()) {
    const hour = new Date(now).getHours();
    const repeat = !current && previous && now - previous.time < 10000 &&
      previous.id === last?.id && previous.amount === amount && previous.goal === goal;
    let scene, index;
    if (repeat) {
      // 深夜的四句按顺序说完，再进入连续双击的对话。
      if (previous.scene === 'late' && previous.index < lines.late.length - 1) {
        scene = 'late';
        index = previous.index + 1;
      } else {
        scene = 'again';
        index = previous.scene === 'again' ? (previous.index + 1) % lines.again.length : 0;
      }
    } else if (amount >= goal) scene = amount === goal ? 'goal' : 'extra';
    else if (current) scene = today.length === 1 ? 'first' : 'drink';
    else if (hour >= 23 || hour < 5) { scene = 'late'; index = 0; }
    else if (!last) scene = 'start';
    else if (now - Date.parse(last.at) >= 90 * 60 * 1000) scene = 'pause';
    else scene = 'progress';
    if (index === undefined) {
      index = positions.get(scene) ?? Math.floor(Math.random() * lines[scene].length);
      positions.set(scene, (index + 1) % lines[scene].length);
    }
    previous = current ? undefined : {time:now, id:last?.id, amount, goal, scene, index};
    return {text:lines[scene][index], url:`assets/kurapika/${scene}-${index + 1}.mp3`};
  }

  // 在用户双击时先激活音频，等记录成功、角色放下杯子后才出声。
  function activate() {
    try {
      context ??= new AudioContext();
      ready = context.state === 'running' ? undefined : context.resume().catch(() => {});
    } catch (error) {
      console.warn('无法开启角色语音', error);
    }
  }
  function stop() {
    serial++;
    if (source) { source.stop(); source.disconnect(); source = undefined; }
  }
  function reset() {
    stop();
    previous = undefined;
    positions.clear();
  }
  async function speak(line, onStart) {
    if (!context) return;
    const ticket = serial;
    try {
      const response = await fetch(line.url);
      if (!response.ok) throw Error(String(response.status));
      const data = await response.arrayBuffer();
      if (ticket !== serial) return;
      const audio = await context.decodeAudioData(data);
      await ready;
      if (ticket !== serial || document.hidden || context.state !== 'running') return;
      const node = context.createBufferSource();
      node.buffer = audio;
      node.connect(context.destination);
      node.onended = () => {
        node.disconnect();
        if (source === node) source = undefined;
      };
      node.start();
      source = node;
      onStart(audio.duration);
    } catch (error) {
      if (ticket === serial) console.warn('角色语音暂不可用', error);
    }
  }
  return {select, activate, stop, reset, speak};
})();
