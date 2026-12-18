// 用独立页面加载实际气泡资源，模拟原生窗口的内容、方位和显示回执。
module.exports = async function installSummary(page) {
  await page.addInitScript(() => {
    if (window !== top) {
      window.__TAURI__ = {
        event:{listen:async (name,fn)=>{parent.popupEvents[name]=fn;}},
        core:{invoke:async (name,args)=>parent.popupCommand(name,args)}
      };
      return;
    }
    let revision = 0, payload;
    window.popupEvents = {};
    window.popupCommand = (name,args) => {
      if (name==='ball_summary_snapshot') return payload;
      if (name==='present_ball_summary' && args.revision===payload?.revision) { if (popup.hidden) popup.hidden=false; }
      if (name==='dismiss_ball_summary') window.dismissSummary({payload:null});
    };
    window.sendSummary = content => {
      if (!content) { payload=undefined; popup.hidden=true; return; }
      payload={content,revision:++revision,side:window.side || 'top'};
      popupEvents['ball-summary-content']?.({payload});
    };
    document.addEventListener('DOMContentLoaded',()=>{
      window.popup=document.createElement('iframe');
      popup.id='popup';
      popup.style.cssText='position:absolute;top:4px;left:0;width:226px;height:148px;border:0';
      popup.hidden=true;
      popup.src='ball-summary.html';
      document.body.append(popup);
    });
  });
};
