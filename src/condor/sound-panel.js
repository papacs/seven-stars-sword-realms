import { cycleDialogFocus, restoreDialogFocus } from '../ui/dialog-focus.js';

// Shared settings for the story and every practice map.
export function createSoundPanel(game, root, { isAllowed, open, close }) {
  const $ = s => root.querySelector(s);
  let soundOpen = false, previousFocus = null;
  const defaults = { sensitivity: 100, motion: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 100 };
  const controls = { ...defaults };
  const touch = game.input.touch.enabled;
  const storageKey = touch ? 'wx.touch-controls.v1' : 'wx.pc-controls.v1';
  const sensitivity = touch ? '滑动灵敏度' : '鼠标灵敏度';
  const hold = touch ? '长按「斩」' : '长按左键或 J';
  const chain = '同一套连招命中两剑后，若真气已满且近处有敌人，自动接剑境。';
  const holdTip = document.createElement('small');
  holdTip.className = 'chold-tip';
  game.hud?.el?.querySelector('.pause .ctl')?.prepend(holdTip);
  game.easyCombat = true;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    game.easyCombat = saved?.easyCombat !== false;
    for (const key of Object.keys(controls)) if (typeof saved?.[key] === 'number' && Number.isFinite(saved[key])) {
      controls[key] = Math.max(key === 'sensitivity' ? 40 : 0, Math.min(key === 'sensitivity' ? 200 : 100, saved[key]));
    }
  } catch { /* browser storage is optional */ }
  root.insertAdjacentHTML('beforeend', `    <section class="cmanual caudiopanel" role="dialog" aria-label="江湖设置" aria-modal="true" hidden><div class="cmwrap"><header class="csettingshead"><h1>江湖设置</h1><button data-audio="close">返回江湖</button></header><nav class="csettingstabs" aria-label="设置分类"><button data-settings="sword" aria-pressed="false">剑境选择</button><button data-settings="sound" aria-pressed="false">声音设置</button></nav><div data-settings-pane="sword" hidden><div class="cssettings"></div><p class="cssettingstip">选择剑路后返回江湖，真气满时点击「气」释放剑境。三路印记与剑意会保留。</p></div><div data-settings-pane="sound" hidden><small class="cdlabel">声音 · 让兵刃清晰，让风雨留白</small><output class="caudiostate" aria-live="polite"></output><meter class="cameter" min="0" max="1" value="0" aria-label="声音输出"></meter><span class="cadblevel"></span><div class="camixer">
      <label>总音量<input data-volume type="range" min="0" max="100" aria-label="总音量"></label>
      <label>乐声<input data-mix="music" type="range" min="0" max="100" aria-label="乐声"></label>
      <label>兵刃与招式<input data-mix="sfx" type="range" min="0" max="100" aria-label="兵刃与招式"></label>
      <label>风雨环境<input data-mix="amb" type="range" min="0" max="100" aria-label="风雨环境"></label>
      <label class="cvoice"><input data-voices type="checkbox">招式呼喝<small>合成人声，可按喜好开启</small></label>
      </div><div class="caudiobuttons"><button data-audio="preview">试听</button><button data-audio="mute">静音</button><button data-audio="recover">恢复声音</button></div><p>切换窗口回来后会尝试恢复声音。若仍无声，可点「恢复声音」。${touch ? '' : '按 M 可快速切换静音。'}</p></div></div></section>`);
  const sword = game.swordArts?.panel;
  if (sword) $('.cssettings').append(sword);
  $('.csettingstabs').insertAdjacentHTML('beforeend', '<button data-settings="controls" aria-pressed="false">操控设置</button>');
  $('.caudiopanel .cmwrap').insertAdjacentHTML('beforeend', `<div data-settings-pane="controls" hidden><small class="cdlabel">${touch ? '触屏' : '键鼠'} · 视角与战斗</small>
    <label class="ceasy"><input type="checkbox" data-easy><span><b>轻松连招</b><small>遇敌${hold}追击连剑，松手停止追击。${chain}关闭后恢复经典操作，${hold}蓄力，松手重斩。</small></span></label>
    <div class="camixer ccontrolmixer"><label>${sensitivity}<span><input data-control="sensitivity" type="range" min="40" max="200" step="5" aria-label="${sensitivity}"><output data-control-value="sensitivity"></output></span></label>
    <label>镜头动效<span><input data-control="motion" type="range" min="0" max="100" step="10" aria-label="镜头动效"><output data-control-value="motion"></output></span></label></div>
    <p>镜头动效调至 0 可关闭战斗震动、受击推拉和冲刺变焦。设置自动保存在本机。</p>
    <div class="cpchelp"><b>先掌握三招，就能见招拆招</b><p>${touch
      ? '<kbd>斩</kbd> 连点出剑，空场长按蓄力，松手重斩<br><kbd>格</kbd> 按住防守，落剑时点按可识破<br><kbd>闪</kbd> 配合左摇杆定向闪避。按住「斩」或「格」时可直接滑到「闪」'
      : '<kbd>左键 / J</kbd> 连按出剑，按住 C 蓄力，松手重斩<br><kbd>右键 / K</kbd> 按住防守，落剑瞬间按下可识破<br><kbd>Space</kbd> 配合 WASD 定向闪避，红色来袭用闪避化解'}</p>
    <p>精准招架或极限闪避后，趁 1.6 秒破绽接近出剑，命中触发「借势回锋」，额外获得剑意与真气。</p>
    <small>${touch ? '右侧空白处滑动转向 · 点「锁」锁敌<br>在「剑境选择」换剑路 · 满气点「气」释放'
      : 'Q / 鼠标中键 锁敌 · B 镜头归位 · 滚轮 调整远近<br>1 / 2 / 3 换剑路 · E 满气剑境 · Shift 疾行 · Esc 暂停'}</small></div>
    <div class="caudiobuttons"><button data-control-reset>恢复操控默认值</button></div></div>`);
  function applyControls(save = false) {
    if (touch) game.input.touch.sensitivity = controls.sensitivity / 100;
    else game.input.sens = .0022 * controls.sensitivity / 100;
    game.camera.effectScale = controls.motion / 100;
    for (const key of Object.keys(controls)) {
      $(`[data-control="${key}"]`).value = String(controls[key]);
      $(`[data-control-value="${key}"]`).textContent = `${controls[key]}%`;
    }
    $('[data-easy]').checked = game.easyCombat;
    holdTip.textContent = game.easyCombat
      ? `轻松连招 · 遇敌${hold}追击，松手停止。${chain}无敌人时长按蓄力。`
      : `经典操作 · ${hold}蓄力，松手重斩。满气时${touch ? '点「气」' : '按 E'}释放剑境。`;
    if (save) try { localStorage.setItem(storageKey, JSON.stringify({ ...controls, easyCombat: game.easyCombat })); } catch { /* optional */ }
  }
  applyControls();
  function showPage(name) {
    for (const pane of root.querySelectorAll('[data-settings-pane]')) pane.hidden = pane.dataset.settingsPane !== name;
    for (const button of root.querySelectorAll('[data-settings]')) button.setAttribute('aria-pressed', String(button.dataset.settings === name));
  }
  function hide() {
    soundOpen = false; $('.caudiopanel').hidden = true;
  }
  function toggleSound() {
    if (!isAllowed() || (game.chapter?.modal && !soundOpen)) return;
    if (soundOpen) {
      hide(); close();
      restoreDialogFocus(previousFocus, game.paused ? pauseMenu?.querySelector('button') : $('[data-do="audio"]'));
      return;
    }
    previousFocus = document.activeElement;
    soundOpen = true; open(); $('.caudiopanel').hidden = false;
    showPage('sword');
    $('.cssettingstip').textContent = game.input.touch.enabled
      ? '选择剑路后返回江湖，真气满时点击「气」释放剑境。三路印记与剑意会保留。'
      : '选择剑路后返回江湖，真气满时按 E 释放剑境；战斗中也可按 1 / 2 / 3 快捷换路。三路印记与剑意会保留。';
    $('.caudiopanel .cmwrap').scrollTop = 0;
    const audio = game.audio;
    $('[data-volume]').value = String(Math.round((audio?.volume ?? .8) * 100));
    for (const input of root.querySelectorAll('[data-mix]')) input.value = String(Math.round((audio?.mix[input.dataset.mix] ?? 1) * 100));
    $('[data-voices]').checked = audio?.mix.voices ?? false;
    $('[data-audio="close"]').focus(); updateAudioState();
  }
  function updateAudioState() {
    if (!soundOpen) return;
    const s = game.audio?.stats();
    const label = !s ? '当前浏览器未能加载声音' : s.muted || s.volume === 0 ? '当前已静音' : s.state === 'running' ? '声音已开启' : '声音尚未开启或已中断，可点「恢复声音」';
    if ($('.caudiostate').textContent !== label) $('.caudiostate').textContent = label;
    const muteLabel = s?.muted ? '取消静音' : '静音';
    if ($('[data-audio="mute"]').textContent !== muteLabel) $('[data-audio="mute"]').textContent = muteLabel;
    const rms = s?.level?.rms ?? 0;
    $('.cameter').value = Math.min(1, rms * 4);
    const db = rms > 0.00001 ? `${Math.round(20 * Math.log10(rms))} dB` : '安静';
    if ($('.cadblevel').textContent !== db) $('.cadblevel').textContent = db;
  }
  root.addEventListener('input', e => {
    if (e.target.matches('[data-easy]')) { game.easyCombat = e.target.checked; applyControls(true); }
    const control = e.target.dataset.control;
    if (Object.hasOwn(controls, control)) { controls[control] = Number(e.target.value); applyControls(true); }
    if (e.target.matches('[data-volume]')) game.audio?.setVolume(Number(e.target.value) / 100);
    if (e.target.dataset.mix) game.audio?.setMix({ [e.target.dataset.mix]: Number(e.target.value) / 100 });
    if (e.target.matches('[data-voices]')) game.audio?.setMix({ voices: e.target.checked });
    updateAudioState();
  });
  root.addEventListener('click', async e => {
    if (e.target.closest('[data-control-reset]')) { Object.assign(controls, defaults); game.easyCombat = true; applyControls(true); }
    const page = e.target.closest('[data-settings]')?.dataset.settings;
    if (page) showPage(page);
    const action = e.target.closest('[data-audio]')?.dataset.audio, audio = game.audio;
    if (action === 'close') toggleSound();
    else if (action === 'mute') audio?.setMuted(!audio.muted);
    else if (action === 'recover' && audio) {
      audio.setMuted(false); if (audio.volume === 0) audio.setVolume(.65);
      await audio.recover(); audio.play('ui:sfx', { kind: 'seal' });
    } else if (action === 'preview' && audio) { await audio.start(); audio.play('ui:sfx', { kind: 'seal' }); }
    updateAudioState();
  });
  const pauseMenu = document.querySelector('.wx .pause .mn');
  if (pauseMenu) {
    const sound = document.createElement('button'); sound.innerHTML = '<b>设置</b><i>sword · sound · controls</i>';
    sound.onclick = toggleSound; pauseMenu.append(sound);
  }

  addEventListener('keydown', e => {
    if (soundOpen) {
      if (cycleDialogFocus(e, $('.caudiopanel'))) return;
      if (!e.repeat && e.code === 'Escape') { e.preventDefault(); toggleSound(); }
      e.stopImmediatePropagation(); return;
    }
    if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyM' && game.state !== 'title' && !game.chapter?.modal) {
      e.preventDefault(); e.stopImmediatePropagation(); game.audio?.setMuted(!game.audio?.muted);
    }
  }, true);
  return { toggle: toggleSound, update: updateAudioState, get isOpen() { return soundOpen; }, hide };
}
