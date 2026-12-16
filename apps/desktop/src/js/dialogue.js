// 台词顺序对应 assets 下各角色同名场景的日语配音编号。试听不改变日常对白的轮换顺序。
function createDialogue(character, name, lines, sampleScene, sampleIndex) {
  function line(scene, index) {
    return {text:lines[scene][index], url:`assets/${character}/${scene}-${index + 1}.mp3`};
  }
  const positions = new Map();
  let previous;

  function select({today, amount, goal}, current, last, now = Date.now()) {
    const hour = new Date(now).getHours();
    const repeat = !current && previous && now - previous.time < 10000 &&
      previous.id === last?.id && previous.amount === amount && previous.goal === goal;
    let scene, index;
    if (repeat) {
      // 深夜的台词按顺序说完，再进入连续双击的对话。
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
    return line(scene, index);
  }

  function reset() {
    previous = undefined;
    positions.clear();
  }
  return {character, name, sample:line(sampleScene, sampleIndex), select, reset};
}

const miaomiao = createDialogue('miaomiao', '猫娘喵喵', {
  start: ['要喝水吗？我也一起。', '水来啦。一起喝吧？'],
  first: ['第一杯，我也有份吗？', '第一杯，跟喵喵碰杯！'],
  drink: ['咕嘟，我也喝了一口喵。', '杯子先放我这儿吧。'],
  progress: ['刚才那杯，我记着呢。', '一杯一杯，慢慢来喵。'],
  again: ['喵？你在叫我吗？', '耳朵好痒呀，嘻嘻。'],
  pause: ['歇一会儿，陪我喝口水。', '忙完了？水还在这儿喵。'],
  goal: ['今天达标啦！摸摸头。', '今天给你一朵小红花！'],
  extra: ['不用勉强，陪我坐坐吧。', '放下杯子，伸个懒腰喵。'],
  late: ['还没睡呀？我陪你。', '好困喵，一起睡吧。']
}, 'start', 1);

const kurapika = createDialogue('kurapika', '酷拉皮卡', {
  start: ['今天也互相提醒，如何？', '出发前，先喝点水。', '第一杯，我陪你喝。', '倒两杯吧。另一杯给我。'],
  first: ['你比我的提醒早了一步。', '看来，你还记得约定。', '这次倒是你提醒了我。', '嗯。我的杯子也空了。'],
  drink: ['你专心做事。我来记。', '慢一点。我等你。', '下次也由我提醒你。', '……好，我也喝一口。'],
  progress: ['我核对过了，数目没错。', '上次那杯，我算进去了。', '先别看数字。你渴吗？', '需要我再提醒你吗？'],
  again: ['又要核对一遍？', '放心，数字没变。', '……你在看我的杯子？', '这样啊。那就换你监督我。'],
  pause: ['先停一下。水在手边吗？', '你又把自己排在最后了。', '一忙就忘。……我也一样。', '先歇一会儿。我有点担心。'],
  goal: ['我就知道，你会守约。', '说到做到。值得信赖。', '……嗯。这样我就放心了。', '明天也拜托你提醒我。'],
  extra: ['约定里可没有逞强这一条。', '不用向我证明什么。', '不必追着数字跑。', '别勉强。你比数字重要。'],
  late: ['还醒着？……我也是。', '劝你休息，我似乎没资格。', '雷欧力会把我俩一起骂的。', '我放下书，你也歇一会儿。']
}, 'drink', 1);
