export const MYSTERY_CLUES = [
  {
    id: 'gate', name: '门槛旧剑痕',
    hint: '村门木槛上，有一道不像刀斧留下的旧痕。靠近按 X 察看。',
    record: '旧痕收尾向右偏了半寸，恰似我的回风收势。木纹已被雨浸黑，痕迹显然早于今夜。是谁在此演过这一剑？',
  },
  {
    id: 'stele', name: '碑阴残句',
    hint: '苔碑背面藏着半行字，靠近按 X 拂开青苔。',
    record: '“二叩问来路，三叩莫回头。”旁边刻着六点星位，第七处只留了一个空圈。檐下的铜铃，或许便是“叩”的去处。',
  },
  {
    id: 'bell', name: '铜铃藏纸',
    hint: '读过碑阴残句后，试着听懂檐下铜铃的回声。',
    record: '照碑句扶铃，两响之后收手，铃舌后的蜡纸随余振松落：“照旧痕，候来客。回风收势，右偏半寸。第七留白，勿署名。”纸边留着一个半月形的小缺口。',
  },
];

// Optional discoveries never alter or gate the main quest.
export class Mystery {
  constructor() { this.reset(); }

  discover(id) {
    if (!['gate', 'stele'].includes(id) || this.discoveries.has(id)) return false;
    this.discoveries.add(id);
    return true;
  }

  ringBell() {
    if (this.discoveries.has('bell')) return 'known';
    this.bellRings++;
    if (this.bellRings === 3) { this.bellRings = 0; return 'warning'; }
    return this.bellRings === 1 ? 'first' : 'second';
  }

  leaveBell() {
    const solved = this.bellRings === 2 && this.discoveries.has('stele') && !this.discoveries.has('bell');
    this.bellRings = 0;
    if (solved) this.discoveries.add('bell');
    return solved;
  }

  get complete() { return MYSTERY_CLUES.every(({ id }) => this.discoveries.has(id)); }

  get nextClue() { return MYSTERY_CLUES.find(({ id }) => !this.discoveries.has(id)) ?? null; }

  reset() {
    this.discoveries = new Set();
    this.bellRings = 0;
    return this;
  }
}

// Two pages preserve the ending's final choice page and its existing pacing.
export function mysteryEnding(mystery, route) {
  const found = mystery.discoveries;
  const gate = found.has('gate'), stele = found.has('stele'), bell = found.has('bell');
  let answer;
  if (gate && stele && bell) {
    answer = '门槛旧痕、碑上空星、铃中蜡纸，拼起来便明白了。首领识得的剑路，恰与旧痕相合；密令又把两条路都算上了。这是布伏兵，不是算命。第七处是谁留的，明日再问；今夜先讨碗热汤。';
  } else if (gate && bell) {
    answer = '铃中记下的“右偏半寸”，与门槛旧痕一丝不差。那人未必见过我，却已照着旧痕学会认剑。是谁把我将走的路，一并写在了纸上？';
  } else if (stele && bell) {
    answer = '碑句指向铜铃，铃中藏纸的缺口又与密令相合。这些记号出自同一场布置。六星俱在，第七留白——等的是一位来客，还是一个不肯留下的名字？';
  } else if (bell) {
    answer = '铃中藏纸与密令的缺口相合，这封信确实有人预先安排。“回风收势，右偏半寸”写得如此细，那人曾在哪里看过我的剑？';
  } else if (gate && stele) {
    answer = '门槛上有我的剑路，碑背却只列六星。若那空圈真是留给来客，檐下的铃声也许还藏着一句没说完的话。留下旧痕的人，是否也曾站在这里？';
  } else if (gate) {
    answer = '首领识得我的收势，门槛旧痕又与这一剑相合。他认出的或许是木上的旧招。可这道早已浸黑的剑痕，究竟出自谁手？';
  } else if (stele) {
    answer = '碑背的“二叩问来路”，不像寻常劝人祈福的话。六点星位之后，为何只剩一个空圈？有人留下了问法，却把答案藏在了别处。';
  } else {
    answer = '密令把两条路都写了，哪头都有人堵着，可算不得未卜先知。信替不了我出剑：人救下了，追兵退了，这一趟不亏。谁安排的，村里还留着线索。';
  }
  return [
    {
      speaker: '郭啸天',
      text: route === 'aid'
        ? '原来密令把灯下、村门都安排了人手。道长先护住伤者，那群人反倒没法拿人逼你。写信再早，也算不准你这一份心。'
        : '原来村门外的枪手也是预先安排的。道长抢下密令，把他们两头堵路的把戏看穿了。写信的人，怕是没料到这一笔。',
    },
    { speaker: '丘处机', text: answer },
  ];
}
