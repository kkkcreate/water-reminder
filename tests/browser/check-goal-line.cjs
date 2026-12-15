const assert = require('node:assert/strict');

module.exports = async function checkGoalLine(page) {
  for (const period of [7, 30]) {
    await page.locator(`[data-period="${period}"]`).click();
    const chart = await page.locator('.stats-chart').evaluate(card => {
      const path = card.querySelector('.target');
      const points = card.querySelectorAll('circle');
      const start = path.getPointAtLength(0);
      const end = path.getPointAtLength(path.getTotalLength());
      const style = getComputedStyle(path);
      return {
        count: points.length,
        range: [start.x, end.x],
        expected: [points[0].cx.baseVal.value, points[points.length-1].cx.baseVal.value],
        stroke: style.stroke,
        width: parseFloat(style.strokeWidth),
        legend: getComputedStyle(card.querySelector('.goal-key')).borderTopColor
      };
    });
    assert.equal(chart.count, period);
    assert.deepEqual(chart.range, chart.expected, '只设置了今天的目标时，参考线仍应覆盖整个周期');
    assert.ok(chart.width >= 2);
    assert.equal(chart.stroke, chart.legend);
    assert.match(await page.locator('#daily-details').innerText(), /未开始记录/);
  }
  await page.locator('[data-period="7"]').click();
};
