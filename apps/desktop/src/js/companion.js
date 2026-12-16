// 对应第六版预览 8.71–10.96 秒的端杯段。每项为原画序号和停留毫秒数。
const sipSequence = [
  [0,120], [1,80], [2,70], [3,70], [4,70], [5,70], [6,80], [7,110], [8,100], [9,100], [10,130],
  [11,380],
  [10,130], [9,110], [8,100], [7,70], [6,70], [5,70], [4,70], [3,70], [2,80], [1,100]
];
function sipPosition(index) {
  return `${index % 4 / 3 * 100}% ${Math.floor(index / 4) * 50}%`;
}

// 两个窗口各自只播放一段本地语音。停止时作废尚未完成的加载和解码。
const companionVoice = (() => {
  let context, ready, source, serial = 0;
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
    if (!source) return;
    source.onended = null;
    source.stop();
    source.disconnect();
    source = undefined;
  }
  async function play(url, onStart, onEnd) {
    stop();
    const ticket = serial;
    try {
      if (!context) throw Error('无法开启音频');
      const response = await fetch(url);
      if (!response.ok) throw Error(String(response.status));
      const data = await response.arrayBuffer();
      if (ticket !== serial) return;
      const audio = await context.decodeAudioData(data);
      await ready;
      if (ticket !== serial || document.hidden) return;
      if (context.state !== 'running') throw Error('音频播放受限');
      const node = context.createBufferSource();
      node.buffer = audio;
      node.connect(context.destination);
      node.onended = () => {
        node.disconnect();
        if (source !== node) return;
        source = undefined;
        onEnd?.();
      };
      node.start();
      source = node;
      onStart(audio.duration);
    } catch (error) {
      if (ticket !== serial) return;
      console.warn('角色语音暂不可用', error);
      onEnd?.(error);
    }
  }
  return {activate, stop, play};
})();
