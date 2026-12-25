import { live } from './live.ts'
let ctx: AudioContext | undefined
export function ping(freq = 650) {
  if(live().user.haptics && freq!==650)navigator.vibrate?.(freq>650?24:12)
  if (!live().user.sound || !window.AudioContext) return
  ctx ??= new AudioContext()
  const o = ctx.createOscillator(), g = ctx.createGain()
  o.frequency.value = freq; o.connect(g); g.connect(ctx.destination)
  g.gain.setValueAtTime(.05, ctx.currentTime); g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + .25)
  o.start(); o.stop(ctx.currentTime + .3)
}
