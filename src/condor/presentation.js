import { levelUrl } from '../levels/index.js';
import { OBJECTIVES } from './story.js';
import { rewardsAt } from './checkpoint.js';

export function createSwordTitle(app, subtitle, newStory, easyCombat = true) {
  const title = document.querySelector('.wx .title');
  if (!title) return;
  title.classList.add('sword-title');
  title.querySelector('.tt').textContent = '七星剑境';
  title.querySelector('.tt').style.fontSize = '';
  title.querySelector('.tg').textContent = subtitle;
  title.querySelector('.en b').textContent = 'SEVEN STARS · SWORD REALMS';
  title.querySelector('.en i').textContent = '借一场风雨，试一身剑意。';
  const go = title.querySelector('.go');
  go.setAttribute('role', 'button'); go.setAttribute('tabindex', '0');
  go.setAttribute('aria-label', '入江湖，开始游戏');
  go.querySelector('.t b').textContent = '入江湖';
  const touch = title.closest('.wx').classList.contains('touch');
  go.querySelector('.t i').textContent = touch ? '轻触启程' : 'ENTER  /  点击启程';
  title.insertAdjacentHTML('beforeend', `
    <div class="ctitle-brand"><b>射雕</b><span>同人演武 · ${newStory ? '风雨序章' : '剑境试炼'}</span></div>
    <div class="ctitle-chart" aria-hidden="true"><svg viewBox="0 0 500 500" fill="none">
      <circle cx="250" cy="250" r="207"/><circle cx="250" cy="250" r="190" stroke-dasharray="1 12"/>
      <circle cx="250" cy="250" r="211" opacity=".45"/>
      ${Array.from({length:72},(_,i)=>`<path transform="rotate(${i*5} 250 250)" d="M250 43v${i%6 ? 5 : 14}"/>`).join('')}
      <path d="M43 250h45m324 0h45M250 43v45m0 324v45"/>
      <path class="dipper" d="M115 140l65 45 65-20 55 72 59 33-25 71-77 28"/>
      <path d="M115 140l130 25 114 105-102 99" opacity=".25"/>
      ${[[115,140],[180,185],[245,165],[300,237],[359,270],[334,341],[257,369]].map(([x,y],i)=>`<g style="--i:${i}" transform="translate(${x} ${y})"><circle r="4" class="star"/><circle r="10" class="halo"/><path class="spark" d="M-13 0L-2 -2 0 -16 2 -2 13 0 2 2 0 16 -2 2Z"/></g>`).join('')}
    </svg><span class="chart-north">北 斗</span><span class="chart-verse">以守凝意<br>以破开路<br>以御成阵</span><small>七星为引 · 三路归一</small></div>
    <div class="ctitle-body">
      <div class="ctitle-note">
        <span>壹　出剑</span><b>${easyCombat ? (touch ? '遇敌长按「斩」自动连招' : '遇敌长按左键或 J 连招') : '连按出剑，长按蓄力'}</b>
        <span>贰　闪避</span><b>${touch ? '手指滑到「闪」躲开重击' : '红招将至，按空格闪避'}</b>
        <span>叁　剑境</span><b>${easyCombat ? '连剑命中，满气自动收招' : (touch ? '真气满时点「气」' : '真气满时按 E 释放')}</b>
      </div>
      <div class="ctitle-save" hidden><small>本机存档</small><strong></strong><span></span></div>
      <div class="ctitle-actions"></div>
    </div>
    <nav class="ctitle-realms" aria-label="选择剑境">${[['niujia','剧情 · 牛家村'],['steppe','演武 · 长风'],['bamboo','演武 · 夜雨'],['town','演武 · 灯火']].map(([id,name])=>`<a href="${levelUrl(id)}" ${id===app.level.id ? 'aria-current="page"' : ''}>${name}</a>`).join('')}</nav>
    <div class="ctitle-foot">${touch ? '左摇杆移动　右侧滑动转向　点「格」招架' : 'WASD 行走　K 招架　Space 闪避' + (newStory ? '　X 前往 / 交谈' : '')}<span>建议佩戴耳机 · 听雨，辨剑</span></div>`);
  const body = title.querySelector('.ctitle-body'), actions = body.querySelector('.ctitle-actions');
  body.prepend(title.querySelector('.en'), title.querySelector('.col'));
  actions.append(go);
  const root = document.getElementById('condor');
  root?.addEventListener('keydown', e => {
    if (e.target.closest('button') && ['Space', 'Enter'].includes(e.code)) e.stopPropagation();
  });
  root?.addEventListener('keyup', e => {
    if (e.target.closest('button') && ['Space', 'Enter'].includes(e.code)) e.stopPropagation();
  });
  if (!newStory) return;
  actions.insertAdjacentHTML('beforeend', '<button type="button" class="ctitle-new" hidden>从头再来</button>');
  title.insertAdjacentHTML('beforeend', `<dialog class="ctitle-confirm" aria-labelledby="ctitle-restart">
    <h2 id="ctitle-restart">重走这一夜？</h2>
    <p>开始新故事会覆盖本机剧情、剑铭和异闻进度。各场最佳战绩会保留。</p>
    <button type="button" autofocus>保留存档</button><button type="button">重新启程</button>
  </dialog>`);
  const confirm = title.querySelector('.ctitle-confirm'), fresh = actions.querySelector('.ctitle-new');
  fresh.onclick = () => confirm.showModal();
  for (const type of ['keydown', 'keyup']) confirm.addEventListener(type, e => e.stopPropagation());
  confirm.querySelector('button').onclick = () => confirm.close();
  confirm.querySelector('button:last-child').onclick = () => { confirm.close(); newStory(); };
  return {
    setCheckpoint(data) {
      const saved = body.querySelector('.ctitle-save');
      saved.hidden = fresh.hidden = !data;
      body.querySelector('.ctitle-note').hidden = !!data;
      if (!data) return;
      const { stage, route, choices, clues } = data, pending = rewardsAt(stage) - choices.length;
      const label = stage === 'complete' ? '留村寻迹' : OBJECTIVES[stage][0];
      saved.querySelector('strong').textContent = label;
      saved.querySelector('span').textContent = [
        route === 'aid' ? '救人' : route === 'pursue' ? '追敌' : '初入牛家村',
        `异闻 ${clues.length}/3`, `剑铭 ${choices.length}`, pending ? `待悟 ${pending}` : '',
      ].filter(Boolean).join('　·　');
      go.querySelector('.t b').textContent = '继续前行';
      go.querySelector('.t i').textContent = touch ? '轻触续玩' : 'ENTER  /  继续';
      go.setAttribute('aria-label', `继续前行，${label}`);
    },
  };
}
