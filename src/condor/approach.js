// A steering assist for exploration. Input.update rebuilds move from real devices every frame.
// The player controller still owns acceleration, turning, collision and the final braking distance.
export function createApproach(game) {
  let target = null, best = Infinity, stuck = 0;
  function cancel() { target = null; }
  function toggle(point) {
    target = target ? null : point;
    if (target) game.camera.yawT = Math.atan2(target.x - game.player.pos.x, target.z - game.player.pos.z);
    best = Infinity; stuck = 0;
    return !!target;
  }
  function update(dt) {
    if (!target) return;
    const { player, input, camera } = game;
    if (game.state !== 'playing' || game.paused || game.chapter?.modal || game.director.state !== 'explore' ||
        !player.alive || !player.controlEnabled || player.inCombat || player.state !== 'loco' ||
        input.move.lengthSq() > 0 || input.look.lengthSq() > .0001 || input.touch.n || input.anyPressed) return cancel();
    for (const key in input.b) if (input.b[key].down) return cancel();

    const dx = target.x - player.pos.x, dz = target.z - player.pos.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= 2.25) return cancel();
    if (distance < best - .08) { best = distance; stuck = 0; }
    else if ((stuck += dt) >= 1.2) return cancel();

    // Inverse of Player._readMove. Ease down to a walk in the final metre.
    const c = Math.cos(camera.heading), s = Math.sin(camera.heading);
    const scale = Math.min(1, .4 + .6 * (distance - 2.25)) / distance;
    input.move.set((dz * s - dx * c) * scale, (dx * s + dz * c) * scale);
  }
  return { toggle, cancel, get active() { return !!target; }, update };
}
