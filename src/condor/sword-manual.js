// The same combat controls apply to the story and every practice map.
export function swordManual(touch, sandbox = false) {
  const attack = touch ? '「斩」' : '左键或 J';
  const guard = touch ? '「格」' : '右键或 K';
  const dodge = touch ? '「闪」' : '空格';
  const controls = touch
    ? '左手移动，右手滑动转向。点「锁」锁敌，在「剑路」中换势。'
    : 'WASD 行走　Q 锁定　1 / 2 / 3 换势　B 视角归位　M 静音　Esc 暂停';
  const close = sandbox ? '返回演武' : touch ? '合上剑谱' : '合上剑谱 · Z';
  return `<section class="cmanual${sandbox ? ' csandboxbook' : ''}" role="dialog" aria-label="${sandbox ? '七星剑谱' : '全真剑谱'}" aria-modal="true" hidden>
    <div class="cmwrap"><small class="cdlabel">本作原创武学系统</small><h1>七星剑境</h1>
    <p>遇敌长按${attack}追击连剑。满气时，一套命中两剑就会对近敌施展剑境，也可${touch ? '点「气」' : '按 E'}主动释放。可在「设置」里关闭轻松连招，改为长按蓄力。</p>
    <div class="cmgrid">
      <article><small>${touch ? '' : '1 · '}守势</small><h3>回风剑围</h3><p>环身出剑，击破近敌架势，恢复自身气血。北斗合一时范围更广，回血更多。</p></article>
      <article><small>${touch ? '' : '2 · '}破势</small><h3>惊雷贯日</h3><p>剑气沿直线贯穿远处敌人，适合压制首领。强化后伤害和破势能力提高。</p></article>
      <article><small>${touch ? '' : '3 · '}御势</small><h3>流云三叠</h3><p>三道剑气向前散开，压制多名敌人。贴身释放时，几道剑气能同时命中一人。</p></article>
      <article><small>连按${attack}</small><h3>连环剑</h3><p>四段剑式各有方向和距离，命中积攒真气。${touch ? '空场长按「斩」蓄力' : '按住 C 蓄力'}，松手重斩，压制架势。</p></article>
      <article><small>落剑时按${guard}</small><h3>借势回锋</h3><p>精准招架或极限闪避后，1.6 秒内近战命中可提高 35% 伤害、60% 架势伤害，另得 1 星剑意和 12 真气。挥空不消耗机会，受击会打断。</p></article>
      <article><small>${touch ? '从「斩」或「格」滑向「闪」' : 'WASD 配合空格'}</small><h3>破阵身法</h3><p>红色重击无法招架。按${dodge}穿过来袭，再点${attack}追身出剑。按住${guard}可防守普通攻击。</p></article>
    </div>
    <p>精准招架得 2 星剑意，极限闪避、制敌各得 1 星。3 星强化剑境，7 星北斗合一。三路各施一次强化剑境也能合一。印记跨战保留，合一或失败清空。完成试招另得 2 星与 30 真气。</p>
    <p>${controls}</p><button class="cmclose">${close}</button></div></section>`;
}
